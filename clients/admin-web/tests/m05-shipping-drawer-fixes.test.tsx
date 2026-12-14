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
  BASE_ERROR_MESSAGES,
  resolveErrorMessage,
} from "../src/domain/errorCatalog";
import { createAppQueryClient } from "../src/hooks/useAppQueryClient";
import { OrderDrawerFooter } from "../src/pages/merchant/shipping/OrderDetailSummary";
import { OrderDrawer } from "../src/pages/merchant/shipping/OrderDrawer";
import { OrderShipForm } from "../src/pages/merchant/shipping/OrderShipForm";
import {
  OrderShipmentList,
  SHIPMENT_STATE_META,
  resolveShipmentStateMeta,
} from "../src/pages/merchant/shipping/OrderShipmentList";
import {
  INITIAL_CORRECTION,
  INITIAL_EXTENSION,
  INITIAL_PICKUP_VERIFY,
  createInitialShipForm,
  isOrderDrawerDirty,
  sanitizeSplitQuantity,
} from "../src/pages/merchant/shipping/orderDrawerModel";
import {
  mapMerchantShipment,
  type MerchantShipment,
} from "../src/queries/merchantOpsQueries";
import type { Order, Product } from "../src/types";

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

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: "ord_m05_01",
    mode: "wholesale",
    merchantId: "mer_m05_01",
    merchant: "杭州测试仓",
    buyer: "张三采购部",
    item: "304 不锈钢法兰 DN50",
    amount: 4200,
    delivery: "自提",
    status: "待发货",
    statusCode: "TO_SHIP",
    createdAt: "2026-12-10T08:00:00Z",
    warehouse: "杭州总仓",
    deliveryInfo: {
      receiver: "张三",
      phone: "13800138000",
      address: "杭州市钱塘区经六路 88 号",
      pickupPointName: "杭州钱塘直营仓",
    },
    lines: [
      {
        id: "line_1",
        listingId: "lst_1",
        stockId: "stk_1",
        title: "304 不锈钢法兰 DN50",
        quantity: 10,
        shipped: 0,
        received: 0,
        amount: 4200,
        fulfillmentMode: "COMPANY_WAREHOUSE",
      },
    ],
    ...overrides,
  };
}

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: "stk_1",
    title: "304 不锈钢法兰 DN50",
    mode: "wholesale",
    status: "PUBLISHED",
    merchantId: "mer_m05_01",
    merchantName: "杭州测试仓",
    category: "工程材料",
    price: 420,
    stock: 100,
    sold: 10,
    updatedAt: "2026-12-10T08:00:00Z",
    cover: "品",
    accent: "steel",
    ...overrides,
  };
}

function makeShipment(
  overrides: Partial<MerchantShipment> = {},
): MerchantShipment {
  return {
    id: "ship_01",
    version: 1,
    ownerId: "buyer_01",
    merchantId: "mer_m05_01",
    orderId: "ord_m05_01",
    method: "PICKUP",
    quantities: { line_1: 5 },
    received: {},
    carrier: "",
    carrierCode: "",
    trackingNo: "",
    trackingCorrectionCount: 0,
    previousCarrier: "",
    previousTrackingNo: "",
    fulfillmentMode: "COMPANY_WAREHOUSE",
    supplierId: "",
    pickupLocation: "杭州钱塘直营仓 · 杭州市钱塘区经六路 88 号",
    pickupExpiresAt: "2026-12-20T08:00:00Z",
    state: "READY",
    ...overrides,
  };
}

function renderWithProviders(ui: React.ReactNode) {
  const queryClient = createAppQueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <ConsoleThemeProvider surface="merchant">{ui}</ConsoleThemeProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  ensureDomObservers();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Issue #540: Exhaustive shipment status badge mapping", () => {
  it("preserves CANCELLED and REFUNDED states in mapMerchantShipment without coercing to SHIPPED", () => {
    const states: MerchantShipment["state"][] = [
      "READY",
      "SHIPPED",
      "PARTIALLY_RECEIVED",
      "RECEIVED",
      "CANCELLED",
      "REFUNDED",
    ];
    for (const state of states) {
      const mapped = mapMerchantShipment(
        { id: `ship_${state}`, state } as never,
        "mer_m05_01",
      );
      expect(mapped.state).toBe(state);
    }
  });

  it("renders explicit badges for all 6 shipment states and never falls back unknown/cancelled/refunded to 运输中", () => {
    expect(SHIPMENT_STATE_META.READY).toEqual({
      color: "warning",
      label: "待自提",
    });
    expect(SHIPMENT_STATE_META.SHIPPED).toEqual({
      color: "processing",
      label: "运输中",
    });
    expect(SHIPMENT_STATE_META.PARTIALLY_RECEIVED).toEqual({
      color: "cyan",
      label: "部分签收",
    });
    expect(SHIPMENT_STATE_META.RECEIVED).toEqual({
      color: "success",
      label: "已交接",
    });
    expect(SHIPMENT_STATE_META.CANCELLED).toEqual({
      color: "default",
      label: "已取消 / 已过期",
    });
    expect(SHIPMENT_STATE_META.REFUNDED).toEqual({
      color: "default",
      label: "已退款",
    });
    expect(resolveShipmentStateMeta("FUTURE_CUSTOM_STATE")).toEqual({
      color: "default",
      label: "FUTURE_CUSTOM_STATE",
    });

    const shipments: MerchantShipment[] = [
      makeShipment({ id: "ship_ready", state: "READY", method: "PICKUP" }),
      makeShipment({
        id: "ship_shipped",
        state: "SHIPPED",
        method: "SHIP",
        carrier: "顺丰速运",
        trackingNo: "SF1001",
      }),
      makeShipment({
        id: "ship_partial",
        state: "PARTIALLY_RECEIVED",
        method: "SHIP",
        carrier: "德邦快递",
        trackingNo: "DB1002",
      }),
      makeShipment({
        id: "ship_received",
        state: "RECEIVED",
        method: "SHIP",
        carrier: "中通快递",
        trackingNo: "ZTO1003",
      }),
      makeShipment({
        id: "ship_cancelled",
        state: "CANCELLED",
        method: "PICKUP",
      }),
      makeShipment({
        id: "ship_refunded",
        state: "REFUNDED",
        method: "SHIP",
        carrier: "京东物流",
        trackingNo: "JD1004",
      }),
    ];

    renderWithProviders(
      <OrderShipmentList
        orderShipments={shipments}
        canShip
        canVerifyPickup
        busy={false}
        trackingMap={{}}
        extension={INITIAL_EXTENSION}
        correction={INITIAL_CORRECTION}
        pickupVerify={INITIAL_PICKUP_VERIFY}
        onLoadTracking={vi.fn()}
        onExtensionChange={vi.fn()}
        onConfirmExtension={vi.fn()}
        onStartCorrection={vi.fn()}
        onCorrectionChange={vi.fn()}
        onCancelCorrection={vi.fn()}
        onSubmitCorrection={vi.fn()}
        onPickupCodeChange={vi.fn()}
        onVerifyPickup={vi.fn()}
      />,
    );

    expect(screen.getByText("待自提")).toBeTruthy();
    expect(screen.getAllByText("运输中")).toHaveLength(1);
    expect(screen.getByText("部分签收")).toBeTruthy();
    expect(screen.getByText("已交接")).toBeTruthy();
    expect(screen.getByText("已取消 / 已过期")).toBeTruthy();
    expect(screen.getByText("已退款")).toBeTruthy();
  });
});

describe("Issue #541 (Drawer): visible detail-mode error alert/toast and self-pickup ship mode access", () => {
  it("shows error Alert in detail mode and fires onNotify when confirmShipment fails with 422 AFTERSALES_BLOCKS_NEW_SHIPMENT, then clears error on mode switch", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          code: "AFTERSALES_BLOCKS_NEW_SHIPMENT",
          message: "AFTERSALES_BLOCKS_NEW_SHIPMENT",
        }),
        {
          status: 422,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );

    const onNotify = vi.fn();
    const onModeChange = vi.fn();
    const order = makeOrder({ delivery: "自提" });
    const product = makeProduct();

    const { rerender } = renderWithProviders(
      <OrderDrawer
        liveUserId="usr_01"
        merchantId="mer_m05_01"
        order={order}
        product={product}
        orderShipments={[]}
        mode="detail"
        canShip
        canVerifyPickup
        onModeChange={onModeChange}
        onShipmentCreated={vi.fn()}
        onShipmentUpdated={vi.fn()}
        onPickupLookup={vi.fn()}
        onNotify={onNotify}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "备妥通知自提" }));

    const expectedMsg = resolveErrorMessage(
      "AFTERSALES_BLOCKS_NEW_SHIPMENT",
      "merchant",
    )!;
    await waitFor(() => {
      expect(screen.getByText(expectedMsg)).toBeTruthy();
    });
    expect(onNotify).toHaveBeenCalledWith(expectedMsg, "warning");

    // Clicking 「分批 / 改效期备货」 requests mode="ship" and clears shipForm.error
    fireEvent.click(screen.getByRole("button", { name: "分批 / 改效期备货" }));
    expect(onModeChange).toHaveBeenCalledWith("ship");

    rerender(
      <QueryClientProvider client={createAppQueryClient()}>
        <ConsoleThemeProvider surface="merchant">
          <OrderDrawer
            liveUserId="usr_01"
            merchantId="mer_m05_01"
            order={order}
            product={product}
            orderShipments={[]}
            mode="ship"
            canShip
            canVerifyPickup
            onModeChange={onModeChange}
            onShipmentCreated={vi.fn()}
            onShipmentUpdated={vi.fn()}
            onPickupLookup={vi.fn()}
            onNotify={onNotify}
            onClose={vi.fn()}
          />
        </ConsoleThemeProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText("自提备货设置")).toBeTruthy();
    expect(screen.queryByText(expectedMsg)).toBeNull();
    expect(screen.getByRole("button", { name: "确认备妥自提" })).toBeTruthy();
    expect(screen.getByLabelText("自提门店地点")).toBeTruthy();
    expect(screen.getByLabelText("自提有效期")).toBeTruthy();
  });

  it("renders 继续备货 and 分批 / 改效期备货 for partially shipped self-pickup orders, and 确认发货 for express ship mode", () => {
    const partialPickup = makeOrder({
      delivery: "自提",
      status: "部分发货",
      statusCode: "PARTIALLY_SHIPPED",
    });
    const onModeChange = vi.fn();
    renderWithProviders(
      <OrderDrawerFooter
        order={partialPickup}
        mode="detail"
        canShip
        remaining={4}
        busy={false}
        onModeChange={onModeChange}
        onConfirmShipment={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "分批 / 改效期备货" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "继续备货" })).toBeTruthy();

    cleanup();
    const expressOrder = makeOrder({ delivery: "物流" });
    renderWithProviders(
      <OrderDrawer
        liveUserId="usr_01"
        merchantId="mer_m05_01"
        order={expressOrder}
        product={makeProduct()}
        orderShipments={[]}
        mode="ship"
        canShip
        canVerifyPickup
        onModeChange={vi.fn()}
        onShipmentCreated={vi.fn()}
        onShipmentUpdated={vi.fn()}
        onPickupLookup={vi.fn()}
        onNotify={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("录单发货")).toBeTruthy();
    expect(screen.getByRole("button", { name: "确认发货" })).toBeTruthy();
  });
});

describe("Issue #546: Form maxLength constraints, NaN-proof split quantities, and INVALID_TRACKING copy", () => {
  it("uses domain-neutral INVALID_TRACKING copy and preserves accurate INVALID_CARRIER / INVALID_REASON copy", () => {
    expect(BASE_ERROR_MESSAGES.INVALID_TRACKING).toBe(
      "请填写有效的物流运单号（1-100 个字符）",
    );
    expect(resolveErrorMessage("INVALID_TRACKING", "merchant")).toBe(
      "请填写有效的物流运单号（1-100 个字符）",
    );
    expect(resolveErrorMessage("INVALID_TRACKING", "merchant")).not.toContain(
      "退货",
    );
    expect(BASE_ERROR_MESSAGES.INVALID_CARRIER).toContain("80");
    expect(BASE_ERROR_MESSAGES.INVALID_REASON).toContain("原因说明");
  });

  it("enforces maxLength attributes on express, pickup, extension, and tracking correction inputs", () => {
    const expressOrder = makeOrder({ delivery: "物流" });
    const lines = expressOrder.lines!;
    const form = createInitialShipForm(expressOrder, lines);

    renderWithProviders(
      <OrderShipForm
        order={expressOrder}
        lines={lines}
        remaining={10}
        canShip
        shipForm={form}
        onPatchForm={vi.fn()}
        onToggleSplitShipping={vi.fn()}
        onQuantityChange={vi.fn()}
        onIssueWaybill={vi.fn()}
      />,
    );
    expect(
      (screen.getByLabelText("快递物流公司") as HTMLInputElement).maxLength,
    ).toBe(80);
    expect(
      (screen.getByLabelText("物流运单号") as HTMLInputElement).maxLength,
    ).toBe(100);

    cleanup();
    const pickupOrder = makeOrder({ delivery: "自提" });
    renderWithProviders(
      <OrderShipForm
        order={pickupOrder}
        lines={pickupOrder.lines!}
        remaining={10}
        canShip
        shipForm={createInitialShipForm(pickupOrder, pickupOrder.lines!)}
        onPatchForm={vi.fn()}
        onToggleSplitShipping={vi.fn()}
        onQuantityChange={vi.fn()}
        onIssueWaybill={vi.fn()}
      />,
    );
    expect(
      (screen.getByLabelText("自提门店地点") as HTMLInputElement).maxLength,
    ).toBe(500);

    cleanup();
    const pickupShip = makeShipment({
      id: "ship_ext",
      method: "PICKUP",
      state: "READY",
    });
    const expressShip = makeShipment({
      id: "ship_corr",
      method: "SHIP",
      state: "SHIPPED",
      carrier: "顺丰速运",
      trackingNo: "SF100",
    });
    renderWithProviders(
      <OrderShipmentList
        orderShipments={[pickupShip, expressShip]}
        canShip
        canVerifyPickup
        busy={false}
        trackingMap={{}}
        extension={{ shipmentId: "ship_ext", expiresAt: "", reason: "" }}
        correction={{
          shipmentId: "ship_corr",
          carrier: "顺丰速运",
          trackingNo: "SF100",
          reason: "",
          busy: false,
          error: "",
        }}
        pickupVerify={INITIAL_PICKUP_VERIFY}
        onLoadTracking={vi.fn()}
        onExtensionChange={vi.fn()}
        onConfirmExtension={vi.fn()}
        onStartCorrection={vi.fn()}
        onCorrectionChange={vi.fn()}
        onCancelCorrection={vi.fn()}
        onSubmitCorrection={vi.fn()}
        onPickupCodeChange={vi.fn()}
        onVerifyPickup={vi.fn()}
      />,
    );
    expect(
      (screen.getByLabelText("延期原因") as HTMLInputElement).maxLength,
    ).toBe(500);
    expect(
      (screen.getByLabelText("更正快递公司") as HTMLInputElement).maxLength,
    ).toBe(80);
    expect(
      (screen.getByLabelText("新物流单号") as HTMLInputElement).maxLength,
    ).toBe(100);
    expect(
      (screen.getByLabelText("更正原因") as HTMLInputElement).maxLength,
    ).toBe(500);
  });

  it("guards split quantity input against NaN, empty, non-numeric, negative, and out-of-range values", () => {
    expect(sanitizeSplitQuantity(Number.NaN, 10)).toBe(0);
    expect(sanitizeSplitQuantity(null, 10)).toBe(0);
    expect(sanitizeSplitQuantity(undefined, 10)).toBe(0);
    expect(sanitizeSplitQuantity("", 10)).toBe(0);
    expect(sanitizeSplitQuantity("abc", 10)).toBe(0);
    expect(sanitizeSplitQuantity(-5, 10)).toBe(0);
    expect(sanitizeSplitQuantity("-5", 10)).toBe(0);
    expect(sanitizeSplitQuantity(4.9, 10)).toBe(4);
    expect(sanitizeSplitQuantity(999, 10)).toBe(10);
    expect(sanitizeSplitQuantity("7abc", 10)).toBe(7);

    const order = makeOrder({ delivery: "物流" });
    const lines = order.lines!;
    const form = {
      ...createInitialShipForm(order, lines),
      splitShipping: true,
      quantities: { line_1: Number.NaN },
    };
    const onQuantityChange = vi.fn();
    renderWithProviders(
      <OrderShipForm
        order={order}
        lines={lines}
        remaining={10}
        canShip
        shipForm={form}
        onPatchForm={vi.fn()}
        onToggleSplitShipping={vi.fn()}
        onQuantityChange={onQuantityChange}
        onIssueWaybill={vi.fn()}
      />,
    );

    const qtyInput = screen.getByLabelText(
      "304 不锈钢法兰 DN50本次发货数量",
    ) as HTMLInputElement;
    expect(qtyInput.value).toBe("0");

    fireEvent.change(qtyInput, { target: { value: "abc" } });
    fireEvent.blur(qtyInput);
    for (const [, qty] of onQuantityChange.mock.calls) {
      expect(Number.isFinite(qty)).toBe(true);
      expect(qty).toBeGreaterThanOrEqual(0);
      expect(qty).toBeLessThanOrEqual(10);
    }
  });
});

describe("Issue #548 (Drawer): Full dirty-state tracking, extension cancel, and per-shipment pickup verify errors", () => {
  it("tracks all editable fields accurately via isOrderDrawerDirty", () => {
    const order = makeOrder({ delivery: "自提" });
    const lines = order.lines!;
    const baseForm = createInitialShipForm(order, lines, 1_700_000_000_000);

    const baseInput = {
      mode: "ship" as const,
      shipForm: baseForm,
      initialShipForm: baseForm,
      extension: INITIAL_EXTENSION,
      correction: INITIAL_CORRECTION,
      correctionBaseline: null,
      pickupVerify: INITIAL_PICKUP_VERIFY,
    };

    expect(isOrderDrawerDirty(baseInput)).toBe(false);
    expect(
      isOrderDrawerDirty({
        ...baseInput,
        shipForm: { ...baseForm, trackingNo: "SF123" },
      }),
    ).toBe(true);
    expect(
      isOrderDrawerDirty({
        ...baseInput,
        shipForm: { ...baseForm, carrier: "中通快递" },
      }),
    ).toBe(true);
    expect(
      isOrderDrawerDirty({
        ...baseInput,
        shipForm: { ...baseForm, pickupLocation: "新自提门店 B 区" },
      }),
    ).toBe(true);
    expect(
      isOrderDrawerDirty({
        ...baseInput,
        shipForm: { ...baseForm, pickupExpiresAt: "2026-12-30T12:00" },
      }),
    ).toBe(true);
    expect(
      isOrderDrawerDirty({
        ...baseInput,
        shipForm: {
          ...baseForm,
          splitShipping: true,
          quantities: { line_1: 4 },
        },
      }),
    ).toBe(true);
    // Detail mode checks extension, correction, and pickup verify codes
    expect(
      isOrderDrawerDirty({
        ...baseInput,
        mode: "detail",
        extension: {
          shipmentId: "ship_01",
          expiresAt: "",
          reason: "买家协商顺延",
        },
      }),
    ).toBe(true);
    expect(
      isOrderDrawerDirty({
        ...baseInput,
        mode: "detail",
        correction: {
          shipmentId: "ship_02",
          carrier: "顺丰速运",
          trackingNo: "SF100",
          reason: "",
          busy: false,
          error: "",
        },
        correctionBaseline: { carrier: "顺丰速运", trackingNo: "SF100" },
      }),
    ).toBe(false);
    expect(
      isOrderDrawerDirty({
        ...baseInput,
        mode: "detail",
        correction: {
          shipmentId: "ship_02",
          carrier: "顺丰速运",
          trackingNo: "SF200",
          reason: "",
          busy: false,
          error: "",
        },
        correctionBaseline: { carrier: "顺丰速运", trackingNo: "SF100" },
      }),
    ).toBe(true);
    expect(
      isOrderDrawerDirty({
        ...baseInput,
        mode: "detail",
        pickupVerify: {
          ...INITIAL_PICKUP_VERIFY,
          codes: { ship_01: "1234" },
        },
      }),
    ).toBe(true);
  });

  it("isolates pickup verification errors per shipment card and supports extension cancel + dirty guard", async () => {
    const onClose = vi.fn();
    const onPickupLookup = vi
      .fn()
      .mockRejectedValue(
        Object.assign(new Error("INVALID_PICKUP_CODE"), {
          code: "INVALID_PICKUP_CODE",
        }),
      );

    const ship1 = makeShipment({ id: "ship_p1", state: "READY" });
    const ship2 = makeShipment({ id: "ship_p2", state: "READY" });

    renderWithProviders(
      <OrderDrawer
        liveUserId="usr_01"
        merchantId="mer_m05_01"
        order={makeOrder({ delivery: "自提" })}
        product={makeProduct()}
        orderShipments={[ship1, ship2]}
        mode="detail"
        canShip
        canVerifyPickup
        onModeChange={vi.fn()}
        onShipmentCreated={vi.fn()}
        onShipmentUpdated={vi.fn()}
        onPickupLookup={onPickupLookup}
        onNotify={vi.fn()}
        onClose={onClose}
      />,
    );

    // 1. Open extension panel on card 1, type reason, verify dirty confirm triggers, then cancel extension -> clean close
    const extendButtons = screen.getAllByRole("button", {
      name: "延长自提期限",
    });
    fireEvent.click(extendButtons[0]);
    fireEvent.change(screen.getByLabelText("延期原因"), {
      target: { value: "买家临时出差" },
    });

    // Both Drawer header X ("关闭") and footer button ("关 闭") route through ConsoleDrawer requestClose
    fireEvent.click(screen.getByRole("button", { name: "关 闭" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.getByText("当前有尚未提交保存的编辑内容，确认放弃并关闭吗？"),
    ).toBeTruthy();
    // Repeated close while dirty confirm is visible must stay idempotent and never discard data
    fireEvent.click(screen.getByRole("button", { name: "关 闭" }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));

    // Cancel extension panel clears dirty state
    fireEvent.click(screen.getByRole("button", { name: /^取\s*消$/ }));
    expect(screen.queryByLabelText("延期原因")).toBeNull();

    // 2. Per-shipment pickup verify error isolation
    const codeInputs = screen.getAllByLabelText("抽屉内提货码核查");
    const verifyButtons = screen.getAllByRole("button", {
      name: "核查并转至核销台",
    });
    expect(codeInputs).toHaveLength(2);

    // Enter code on card 1 and trigger failure
    fireEvent.change(codeInputs[0], { target: { value: "11112222" } });
    fireEvent.click(verifyButtons[0]);

    const expectedVerifyErr = resolveErrorMessage(
      "INVALID_PICKUP_CODE",
      "merchant",
    )!;
    await waitFor(() => {
      expect(screen.getAllByText(expectedVerifyErr)).toHaveLength(1);
    });

    const card1 = codeInputs[0].closest(".ant-card") as HTMLElement;
    const card2 = codeInputs[1].closest(".ant-card") as HTMLElement;
    expect(within(card1).getByText(expectedVerifyErr)).toBeTruthy();
    expect(within(card2).queryByText(expectedVerifyErr)).toBeNull();

    // Typing into card 2 must NOT clear card 1's error
    fireEvent.change(codeInputs[1], { target: { value: "3333" } });
    expect(within(card1).getByText(expectedVerifyErr)).toBeTruthy();

    // Typing into card 1 clears ONLY card 1's error
    fireEvent.change(codeInputs[0], { target: { value: "11112223" } });
    expect(within(card1).queryByText(expectedVerifyErr)).toBeNull();

    // Because verify codes are non-empty, clicking 关闭 triggers sticky dirty guard; clicking 放弃修改并关闭 calls onClose
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "放弃修改并关闭" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
