import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));

const clearanceSource = new URL(
  "../../clients/admin-web/src/pages/merchant/clearance/clearanceHelpers.ts",
  import.meta.url,
);
const shippingSource = new URL(
  "../../clients/admin-web/src/pages/merchant/shipping/shippingHelpers.ts",
  import.meta.url,
);

const { module: clearance } = await runnerImport(
  fileURLToPath(clearanceSource),
  { configFile: false },
);
const { module: shipping } = await runnerImport(
  fileURLToPath(shippingSource),
  { configFile: false },
);

test("clearanceHelpers: constants and conditionLabel resolve known codes and fall back for unknown/empty", () => {
  assert.equal(clearance.CONDITION_OPTIONS.length, 5);
  assert.deepEqual(clearance.CLEARANCE_UNIT_PILLS, ["台", "件", "组", "套", "箱"]);
  assert.deepEqual(clearance.EXPIRY_DAY_PILLS, [7, 15, 30, 60]);
  assert.ok(clearance.STANDARD_OWNERSHIP_DECLARATION.includes("合法完整处分权"));

  for (const [code, label] of [
    ["NEW_OVERSTOCK", "全新尾货"],
    ["DISPLAY_SAMPLE", "门店撤场9成新"],
    ["USED_EQUIPMENT", "闲置设备"],
    ["OTHER", "轻微瑕疵"],
    ["MIXED_ASSETS", "整店撤场打包"],
    ["UNKNOWN_GRADE", "UNKNOWN_GRADE"],
    ["", ""],
  ]) {
    assert.equal(clearance.conditionLabel(code), label);
  }
});

test("clearanceHelpers: statusTone and statusLabel map every ProductStatus and fallback", () => {
  for (const [state, tone, label] of [
    ["PUBLISHED", "green", "在售"],
    ["PENDING_REVIEW", "orange", "待审核"],
    ["REJECTED", "red", "已驳回"],
    ["SUSPENDED", "gray", "已下架"],
    ["DRAFT", "gray", "已下架"],
  ]) {
    assert.equal(clearance.statusTone(state), tone, state);
    assert.equal(clearance.statusLabel(state), label, state);
  }
});

test("clearanceHelpers: lotVisualProduct derives price, available stock, condition and inventory visibility", () => {
  const baseLot = {
    lotId: "lot-1",
    listingId: "list-1",
    stockId: "stk-1",
    merchantId: "m-1",
    title: "商用冷柜清仓",
    category: "EQUIPMENT",
    saleMode: "PIECE",
    assets: [],
    unitOrLotPriceCents: 18050,
    negotiable: true,
    disclosure: {
      condition: "DISPLAY_SAMPLE",
      defects: "9成新",
      manufactureYear: 2024,
      publicLocation: "深圳总仓",
      images: ["img-1"],
      handoverTerms: "自提",
      afterSalesTerms: "现状交接",
      policyVersion: "vNext-D-2026",
      ownershipDeclaration: clearance.STANDARD_OWNERSHIP_DECLARATION,
    },
    deliveryMethods: ["SHIP", "PICKUP"],
    deliveryFeeCents: 0,
    expiresAt: "2026-12-31T00:00:00.000Z",
    fulfillmentMode: "COMPANY_WAREHOUSE",
    supplierId: "",
    supplierSkuCode: "",
    supplierCostCents: null,
    lotVersion: 2,
    listingState: "PUBLISHED",
    listingVersion: 3,
    reviewReason: "",
    publishedAt: null,
    hasInventory: true,
    onHand: 10,
    reserved: 3,
    sold: 4,
    inventoryVersion: 1,
    imageUrl: "https://example.invalid/lot.png",
  };

  const visible = clearance.lotVisualProduct(baseLot);
  assert.equal(visible.id, "lot-1");
  assert.equal(visible.listingId, "list-1");
  assert.equal(visible.stockId, "stk-1");
  assert.equal(visible.mode, "clearance");
  assert.equal(visible.price, 180.5);
  assert.equal(visible.stock, 7);
  assert.equal(visible.sold, 4);
  assert.equal(visible.condition, "门店撤场9成新");
  assert.equal(visible.cover, "清");
  assert.equal(visible.accent, "orange");
  assert.equal(visible.status, "PUBLISHED");
  assert.equal(visible.imageUrl, "https://example.invalid/lot.png");

  const overReserved = clearance.lotVisualProduct({
    ...baseLot,
    onHand: 2,
    reserved: 9,
  });
  assert.equal(overReserved.stock, 0);

  const hiddenInv = clearance.lotVisualProduct({
    ...baseLot,
    hasInventory: false,
    disclosure: { ...baseLot.disclosure, condition: "RAW_CODE" },
  });
  assert.equal(hiddenInv.stock, 0);
  assert.equal(hiddenInv.sold, 0);
  assert.equal(hiddenInv.condition, "RAW_CODE");
});

test("clearanceHelpers: fallbackMockLots filters clearance products and preserves modes, dropship and inventory flag", () => {
  assert.deepEqual(clearance.fallbackMockLots([], "m-fallback", true), []);

  const products = [
    {
      id: "w-1",
      title: "批发钢材",
      mode: "wholesale",
      category: "STEEL",
      merchantName: "M",
      merchantId: "m-1",
      price: 99,
      stock: 100,
      sold: 5,
      updatedAt: "—",
      cover: "批",
      accent: "blue",
      status: "PUBLISHED",
    },
    {
      id: "c-piece",
      title: "按件清仓梯",
      mode: "clearance",
      saleMode: "PIECE",
      category: "TOOLS",
      merchantName: "M",
      merchantId: "",
      price: 19.99,
      stock: 0,
      sold: 2,
      updatedAt: "—",
      cover: "清",
      accent: "orange",
      status: "SUSPENDED",
      reason: "待调整",
    },
    {
      id: "c-take",
      listingId: "list-take",
      stockId: "stk-take",
      title: "整店打包冷柜",
      mode: "clearance",
      saleMode: "TAKE_ALL",
      stockSource: "DROPSHIP",
      category: "EQUIPMENT",
      merchantName: "M",
      merchantId: "m-9",
      price: 1200,
      stock: 8,
      sold: 1,
      unit: "套",
      condition: "轻微使用痕迹",
      updatedAt: "—",
      cover: "清",
      accent: "orange",
      status: "PUBLISHED",
      contentVersion: 4,
      listingVersion: 5,
      inventoryVersion: 6,
      imageUrl: "blob:img",
    },
  ];

  const withInv = clearance.fallbackMockLots(products, "m-fallback", true);
  assert.equal(withInv.length, 2);

  assert.equal(withInv[0].lotId, "c-piece");
  assert.equal(withInv[0].listingId, "c-piece");
  assert.equal(withInv[0].stockId, "c-piece");
  assert.equal(withInv[0].merchantId, "m-fallback");
  assert.equal(withInv[0].saleMode, "PIECE");
  assert.equal(withInv[0].assets[0].assetRef, "AST-C-PIECE");
  assert.equal(withInv[0].assets[0].quantity, 1);
  assert.equal(withInv[0].assets[0].unit, "台");
  assert.equal(withInv[0].unitOrLotPriceCents, 1999);
  assert.equal(withInv[0].fulfillmentMode, "COMPANY_WAREHOUSE");
  assert.equal(withInv[0].supplierId, "");
  assert.equal(withInv[0].hasInventory, true);
  assert.equal(withInv[0].onHand, 0);
  assert.equal(withInv[0].sold, 2);
  assert.equal(withInv[0].reviewReason, "待调整");

  assert.equal(withInv[1].lotId, "c-take");
  assert.equal(withInv[1].listingId, "list-take");
  assert.equal(withInv[1].stockId, "stk-take");
  assert.equal(withInv[1].merchantId, "m-9");
  assert.equal(withInv[1].saleMode, "TAKE_ALL");
  assert.equal(withInv[1].assets[0].quantity, 1);
  assert.equal(withInv[1].assets[0].unit, "套");
  assert.equal(withInv[1].unitOrLotPriceCents, 120000);
  assert.equal(withInv[1].fulfillmentMode, "SUPPLIER_DROPSHIP");
  assert.equal(withInv[1].supplierId, "sup-demo-1");
  assert.equal(withInv[1].disclosure.defects, "轻微使用痕迹");
  assert.equal(withInv[1].lotVersion, 4);
  assert.equal(withInv[1].listingVersion, 5);
  assert.equal(withInv[1].inventoryVersion, 6);
  assert.equal(withInv[1].onHand, 8);
  assert.equal(withInv[1].sold, 1);
  assert.equal(withInv[1].imageUrl, "blob:img");

  const withoutInv = clearance.fallbackMockLots(products, "m-fallback", false);
  assert.equal(withoutInv[1].hasInventory, false);
  assert.equal(withoutInv[1].onHand, 0);
  assert.equal(withoutInv[1].sold, 0);
});

test("shippingHelpers: warehouseLines, quantityToShip and availableToShip handle dropship, refunds, freezes and clamping", () => {
  assert.deepEqual(shipping.warehouseLines({}), []);
  assert.deepEqual(shipping.warehouseLines({ lines: [] }), []);

  const order = {
    lines: [
      { id: "l-wh", fulfillmentMode: "COMPANY_WAREHOUSE", quantity: 10, shipped: 2 },
      { id: "l-default", quantity: 5, shipped: 1 },
      { id: "l-drop", fulfillmentMode: "SUPPLIER_DROPSHIP", quantity: 8, shipped: 0 },
    ],
  };
  assert.deepEqual(
    shipping.warehouseLines(order).map((l) => l.id),
    ["l-wh", "l-default"],
  );

  assert.equal(shipping.quantityToShip({ quantity: 10, shipped: 0 }), 10);
  assert.equal(
    shipping.quantityToShip({ quantity: 10, unshippedRefundedQty: 3, shipped: 0 }),
    7,
  );

  assert.equal(
    shipping.availableToShip({
      quantity: 10,
      unshippedRefundedQty: 2,
      shipped: 3,
      frozenUnshippedQty: 1,
    }),
    4,
  );
  assert.equal(shipping.availableToShip({ quantity: 5, shipped: 2 }), 3);
  assert.equal(
    shipping.availableToShip({
      quantity: 5,
      unshippedRefundedQty: 3,
      shipped: 2,
      frozenUnshippedQty: 4,
    }),
    0,
  );
  assert.equal(shipping.availableToShip({ quantity: 2, shipped: 5 }), 0);
});

test("shippingHelpers: tabForOrder and orderStatusTone agree across canonical and legacy orders", () => {
  for (const [statusCode, status, expectedTab, expectedTone] of [
    ["TO_SHIP", "待发货", "WAIT", "orange"],
    ["PARTIALLY_SHIPPED", "部分发货", "PARTIAL", "blue"],
    ["COMPLETED", "已完成", "DONE", "gray"],
    ["SHIPPED", "已发货", "SHIPPED", "green"],
    ["IN_TRANSIT", "配送中", "SHIPPED", "green"],
    ["PENDING_RECEIPT", "待收货", "SHIPPED", "green"],
    ["PENDING_PAYMENT", "待付款", "SHIPPED", "orange"],
    ["CLOSING", "关单核实中", "SHIPPED", "orange"],
    ["CLOSED", "已关闭", "SHIPPED", "gray"],
    ["AFTER_SALES", "售后中", "SHIPPED", "red"],
    ["PAYMENT_EXCEPTION", "付款异常", "SHIPPED", "red"],
    ["SHIPPING_EXCEPTION", "发货异常", "SHIPPED", "red"],
  ]) {
    for (const order of [{ statusCode }, { status }]) {
      assert.equal(shipping.tabForOrder(order), expectedTab, `${statusCode}`);
      assert.equal(
        shipping.orderStatusTone(order, false),
        expectedTone,
        `${statusCode}`,
      );
      assert.equal(
        shipping.orderStatusTone(order, true),
        "orange",
        `${statusCode} ready pickup override`,
      );
    }
  }
});

test("shippingHelpers: deliveryDisplayLabel and formatReceiverCopyText handle all address and placeholder combinations", () => {
  assert.equal(shipping.deliveryDisplayLabel("自提"), "到店自提");
  assert.equal(shipping.deliveryDisplayLabel("物流"), "快递发货");

  assert.equal(
    shipping.formatReceiverCopyText({
      buyer: "采购员A",
      deliveryInfo: {
        receiver: "李经理",
        phone: "13800138000",
        pickupPointName: "华南总仓自提点",
        address: "深圳市宝安区工业路 8 号",
      },
    }),
    "李经理 13800138000 华南总仓自提点 · 深圳市宝安区工业路 8 号",
  );

  assert.equal(
    shipping.formatReceiverCopyText({
      buyer: "采购员B",
      deliveryInfo: {
        receiver: "",
        phone: "—",
        address: "广州市天河区 18 号",
      },
    }),
    "采购员B 广州市天河区 18 号",
  );

  assert.equal(
    shipping.formatReceiverCopyText({ buyer: "仅买家名" }),
    "仅买家名",
  );
  assert.equal(shipping.formatReceiverCopyText({ buyer: "" }), "");
});

test("shippingHelpers: orderVisualProduct matches catalog products or synthesizes fallback with image precedence", () => {
  const catalog = [
    {
      id: "stk-1",
      listingId: "list-1",
      title: "镀锌角钢 40*40",
      mode: "wholesale",
      status: "PUBLISHED",
      merchantId: "m-1",
      merchantName: "华南建材",
      category: "STEEL",
      price: 50,
      stock: 100,
      sold: 10,
      updatedAt: "2026-01-01",
      cover: "钢",
      accent: "blue",
      imageUrl: "catalog-img-1",
    },
    {
      id: "p-2",
      listingId: "list-2",
      title: "商用冰柜标准款 500L",
      mode: "clearance",
      status: "PUBLISHED",
      merchantId: "m-1",
      merchantName: "华南建材",
      category: "EQUIPMENT",
      price: 900,
      stock: 2,
      sold: 0,
      updatedAt: "2026-01-01",
      cover: "冰",
      accent: "orange",
      imageUrl: "catalog-img-2",
    },
  ];

  // Match by stockId; order.imageUrl takes precedence over line and catalog
  const byStock = shipping.orderVisualProduct(
    {
      id: "ord-1",
      item: "fallback",
      mode: "wholesale",
      merchant: "华南建材",
      amount: 200,
      createdAt: "2026-02-01",
      imageUrl: "order-img",
      lines: [
        {
          id: "l-1",
          stockId: "stk-1",
          title: "镀锌角钢",
          quantity: 4,
          shipped: 0,
          received: 0,
          amount: 200,
          imageUrl: "line-img",
        },
      ],
    },
    catalog,
  );
  assert.equal(byStock.id, "stk-1");
  assert.equal(byStock.imageUrl, "order-img");

  // Match by listingId; falls back to line.imageUrl when order.imageUrl absent
  const byListing = shipping.orderVisualProduct(
    {
      id: "ord-2",
      item: "fallback",
      mode: "clearance",
      merchant: "华南建材",
      amount: 900,
      createdAt: "2026-02-01",
      lines: [
        {
          id: "l-2",
          listingId: "list-2",
          title: "其他名",
          quantity: 1,
          shipped: 0,
          received: 0,
          amount: 900,
          imageUrl: "line-img-2",
        },
      ],
    },
    catalog,
  );
  assert.equal(byListing.id, "p-2");
  assert.equal(byListing.imageUrl, "line-img-2");

  // Match by title prefix before " · "; falls back to catalog imageUrl
  const byTitle = shipping.orderVisualProduct(
    {
      id: "ord-3",
      item: "fallback",
      mode: "clearance",
      merchant: "华南建材",
      amount: 900,
      createdAt: "2026-02-01",
      lines: [
        {
          id: "l-3",
          title: "商用冰柜标准款 · 白色",
          quantity: 1,
          shipped: 0,
          received: 0,
          amount: 900,
        },
      ],
    },
    catalog,
  );
  assert.equal(byTitle.id, "p-2");
  assert.equal(byTitle.imageUrl, "catalog-img-2");

  // Synthetic fallback when unmatched (wholesale vs clearance, empty lines)
  const fallbackWholesale = shipping.orderVisualProduct(
    {
      id: "ord-4",
      item: "自定义工程管材",
      mode: "wholesale",
      merchant: "测试店",
      amount: 500,
      createdAt: "2026-02-01",
    },
    catalog,
  );
  assert.equal(fallbackWholesale.id, "ord-4");
  assert.equal(fallbackWholesale.title, "自定义工程管材");
  assert.equal(fallbackWholesale.merchantId, "m-001");
  assert.equal(fallbackWholesale.category, "工程材料");
  assert.equal(fallbackWholesale.accent, "steel");
  assert.equal(fallbackWholesale.stock, 1);

  const fallbackClearance = shipping.orderVisualProduct(
    {
      id: "ord-5",
      item: "尾货清仓",
      mode: "clearance",
      merchantId: "m-88",
      merchant: "清仓店",
      amount: 300,
      createdAt: "2026-02-02",
      lines: [
        {
          id: "l-5",
          title: "折叠桌",
          quantity: 6,
          shipped: 0,
          received: 0,
          amount: 300,
          imageUrl: "line-thumb",
        },
      ],
    },
    [],
  );
  assert.equal(fallbackClearance.title, "折叠桌");
  assert.equal(fallbackClearance.merchantId, "m-88");
  assert.equal(fallbackClearance.category, "清仓商品");
  assert.equal(fallbackClearance.accent, "wood");
  assert.equal(fallbackClearance.stock, 6);
  assert.equal(fallbackClearance.imageUrl, "line-thumb");
});

test("shippingHelpers: applyMockPickupDelta updates received immutably, clamps quantity and derives status", () => {
  const baseOrder = {
    id: "ord-pk-1",
    buyer: "客户A",
    merchant: "门店A",
    item: "设备",
    mode: "clearance",
    amount: 1000,
    delivery: "自提",
    state: "ACTIVE",
    statusCode: "PARTIALLY_SHIPPED",
    status: "部分发货",
    createdAt: "2026-02-01 10:00",
    lines: [
      { id: "l-1", title: "A", quantity: 3, shipped: 2, received: 1, amount: 600 },
      { id: "l-2", title: "B", quantity: 2, shipped: 0, received: 0, amount: 400 },
    ],
  };
  const before = structuredClone(baseOrder);

  // Partial pickup while unshipped items remain -> PARTIALLY_SHIPPED
  const partial = shipping.applyMockPickupDelta(baseOrder, { "l-1": 1 });
  assert.deepEqual(baseOrder, before);
  assert.equal(partial.lines[0].received, 2);
  assert.equal(partial.lines[1].received, 0);
  assert.equal(partial.state, "ACTIVE");
  assert.equal(partial.statusCode, "PARTIALLY_SHIPPED");
  assert.equal(partial.status, "部分发货");
  assert.equal(partial.version, 1);

  // Fully shipped, still partially received -> SHIPPED
  const allShipped = {
    ...baseOrder,
    version: 3,
    lines: [
      { id: "l-1", title: "A", quantity: 3, shipped: 3, received: 1, amount: 600 },
      { id: "l-2", title: "B", quantity: 2, shipped: 2, received: 0, amount: 400 },
    ],
  };
  const stillShipped = shipping.applyMockPickupDelta(allShipped, { "l-1": 2 });
  assert.equal(stillShipped.lines[0].received, 3);
  assert.equal(stillShipped.state, "ACTIVE");
  assert.equal(stillShipped.statusCode, "SHIPPED");
  assert.equal(stillShipped.status, "已发货");
  assert.equal(stillShipped.version, 4);

  // Overflow delta clamps at line.quantity and completes whole order -> COMPLETED
  const completed = shipping.applyMockPickupDelta(stillShipped, { "l-2": 99 });
  assert.equal(completed.lines[1].received, 2);
  assert.equal(completed.state, "COMPLETED");
  assert.equal(completed.statusCode, "COMPLETED");
  assert.equal(completed.status, "已完成");
  assert.equal(completed.version, 5);

  // Empty lines boundary must not falsely complete
  const emptyLines = shipping.applyMockPickupDelta(
    { ...baseOrder, lines: undefined },
    { "l-1": 1 },
  );
  assert.deepEqual(emptyLines.lines, []);
  assert.equal(emptyLines.state, "ACTIVE");
  assert.equal(emptyLines.statusCode, "SHIPPED");
  assert.equal(emptyLines.status, "已发货");
});

test("shippingHelpers: exportOrders runs safely without DOM and emits expected CSV rows when DOM exists", async () => {
  const sampleOrders = [
    {
      id: "ORD-100",
      buyer: "深圳采购",
      item: "镀锌角钢",
      amount: 1234.5,
      status: "待发货",
      createdAt: "2026-02-01 09:00",
      delivery: "自提",
      lines: [
        { id: "l-1", title: "角钢", quantity: 10, shipped: 3, received: 0, amount: 600 },
        { id: "l-2", title: "螺栓", quantity: 5, shipped: 2, received: 0, amount: 634.5 },
      ],
    },
    {
      id: "ORD-101",
      buyer: "广州建材",
      item: "冷柜",
      amount: 800,
      status: "已发货",
      createdAt: "2026-02-02 11:30",
      delivery: "物流",
    },
  ];

  // Safe no-op in headless Node without document
  assert.doesNotThrow(() => shipping.exportOrders([]));
  assert.doesNotThrow(() => shipping.exportOrders(sampleOrders));

  // Verify CSV content and download metadata with a scoped DOM stub
  const prevDocument = globalThis.document;
  const prevCreateObjectURL = URL.createObjectURL;
  const prevRevokeObjectURL = URL.revokeObjectURL;
  let capturedBlob = null;
  let capturedDownload = "";
  let clicked = false;
  let revokedUrl = "";

  try {
    URL.createObjectURL = (blob) => {
      capturedBlob = blob;
      return "blob:test-csv";
    };
    URL.revokeObjectURL = (url) => {
      revokedUrl = url;
    };
    globalThis.document = {
      body: { appendChild() {} },
      createElement() {
        return {
          set download(value) {
            capturedDownload = value;
          },
          click() {
            clicked = true;
          },
          remove() {},
        };
      },
    };

    shipping.exportOrders(sampleOrders);

    assert.equal(clicked, true);
    assert.match(capturedDownload, /^订单发货-\d{4}-\d{2}-\d{2}\.csv$/);
    assert.equal(revokedUrl, "blob:test-csv");
    assert.ok(capturedBlob);
    const text = await capturedBlob.text();
    const lines = text.replace(/^\uFEFF/, "").split("\r\n");
    assert.equal(
      lines[0],
      "订单编号,采购客户,商品明细,订单金额,已发数量,状态,下单时间,交付方式",
    );
    assert.equal(
      lines[1],
      "ORD-100,深圳采购,镀锌角钢,1234.5,5,待发货,2026-02-01 09:00,到店自提",
    );
    assert.equal(
      lines[2],
      "ORD-101,广州建材,冷柜,800,0,已发货,2026-02-02 11:30,快递发货",
    );
  } finally {
    if (prevDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = prevDocument;
    }
    URL.createObjectURL = prevCreateObjectURL;
    URL.revokeObjectURL = prevRevokeObjectURL;
  }
});

test("shippingHelpers: shouldApplyAutoTabAfterRefresh applies auto-tab only when user did not switch tabs during refresh", () => {
  // Happy paths: epoch unchanged across async refresh -> auto-tab allowed
  assert.equal(shipping.shouldApplyAutoTabAfterRefresh(0, 0), true);
  assert.equal(shipping.shouldApplyAutoTabAfterRefresh(3, 3), true);

  // Race counterexamples: user manually switched tab once or multiple times while refresh was in flight
  assert.equal(shipping.shouldApplyAutoTabAfterRefresh(0, 1), false);
  assert.equal(shipping.shouldApplyAutoTabAfterRefresh(2, 3), false);
  assert.equal(shipping.shouldApplyAutoTabAfterRefresh(2, 5), false);
  assert.equal(shipping.shouldApplyAutoTabAfterRefresh(Number.NaN, Number.NaN), false);

  // B004 counterexample simulation: partial pickup handover + manual click to DONE before async refresh resolves
  let activeTab = "WAIT";
  let manualTabEpoch = 0;
  const selectTabManually = (nextTab) => {
    manualTabEpoch += 1;
    activeTab = nextTab;
  };
  const applyRefreshAutoTab = (capturedEpoch, order) => {
    if (shipping.shouldApplyAutoTabAfterRefresh(capturedEpoch, manualTabEpoch)) {
      activeTab = order.state === "COMPLETED" ? "DONE" : shipping.tabForOrder(order);
    }
  };

  const baseOrder = {
    id: "ord-b004-race",
    buyer: "赵店长",
    merchant: "自营门店",
    item: "工程材料",
    mode: "wholesale",
    amount: 200,
    delivery: "自提",
    state: "ACTIVE",
    statusCode: "PARTIALLY_SHIPPED",
    status: "部分发货",
    createdAt: "2026-02-01 10:00",
    lines: [{ id: "l-1", title: "角钢", quantity: 10, shipped: 4, received: 0, amount: 200 }],
  };

  // Batch 1 (4/10): handover starts -> user clicks DONE before async refresh finishes -> DONE must NOT be clobbered to PARTIAL
  const batch1CapturedEpoch = manualTabEpoch;
  const afterBatch1 = shipping.applyMockPickupDelta(baseOrder, { "l-1": 4 });
  selectTabManually("DONE");
  applyRefreshAutoTab(batch1CapturedEpoch, afterBatch1);
  assert.equal(afterBatch1.state, "ACTIVE");
  assert.equal(shipping.tabForOrder(afterBatch1), "PARTIAL");
  assert.equal(activeTab, "DONE");

  // Batch 1 without manual switch: auto-tab moves to PARTIAL as expected
  const cleanPartialCapturedEpoch = manualTabEpoch;
  applyRefreshAutoTab(cleanPartialCapturedEpoch, afterBatch1);
  assert.equal(activeTab, "PARTIAL");

  // Batch 2 (remaining 6/10) without manual switch: auto-tab moves to DONE
  const fullyShippedBatch2 = {
    ...afterBatch1,
    lines: [{ ...afterBatch1.lines[0], shipped: 10 }],
  };
  const batch2CapturedEpoch = manualTabEpoch;
  const afterBatch2 = shipping.applyMockPickupDelta(fullyShippedBatch2, { "l-1": 6 });
  applyRefreshAutoTab(batch2CapturedEpoch, afterBatch2);
  assert.equal(afterBatch2.state, "COMPLETED");
  assert.equal(activeTab, "DONE");
});
