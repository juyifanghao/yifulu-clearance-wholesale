import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const React = admin("react");
const { renderToStaticMarkup } = admin("react-dom/server");

const clearanceSource = new URL(
  "../../clients/admin-web/src/pages/merchant/clearance/clearanceHelpers.ts",
  import.meta.url,
);
const shippingSource = new URL(
  "../../clients/admin-web/src/pages/merchant/shipping/shippingHelpers.ts",
  import.meta.url,
);
const managementHelpersSource = new URL(
  "../../clients/admin-web/src/domain/managementConsole.ts",
  import.meta.url,
);
const domainLabelsSource = new URL(
  "../../clients/admin-web/src/constants/domainLabels.ts",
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
const { module: managementHelpers } = await runnerImport(
  fileURLToPath(managementHelpersSource),
  { configFile: false },
);
const { module: domainLabels } = await runnerImport(
  fileURLToPath(domainLabelsSource),
  { configFile: false },
);

async function loadManagementPages() {
  const src = fileURLToPath(
    new URL("../../clients/admin-web/src/", import.meta.url),
  ).replaceAll("\\", "/");
  const entry = "virtual:management-console-pages-test";
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  try {
    return (
      await runnerImport(entry, {
        configFile: false,
        plugins: [
          {
            name: "management-console-pages-test-entry",
            resolveId(id) {
              if (id === entry) return "\0" + entry;
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export { api } from "/@fs/${src}services/api.ts";`,
                  `export * as merchantStockAlert from "/@fs/${src}domain/merchantStockAlert.ts";`,
                  `export { MerchantDashboardPage } from "/@fs/${src}pages/merchant/MerchantDashboardPage.tsx";`,
                  `export { MerchantsPage } from "/@fs/${src}pages/management/MerchantsPage.tsx";`,
                  `export { SettingsPage } from "/@fs/${src}pages/management/SettingsPage.tsx";`,
                  `export { InventoryPage } from "/@fs/${src}pages/management/InventoryPage.tsx";`,
                  `export { InventoryAdjustModal } from "/@fs/${src}pages/management/inventory/InventoryAdjustModal.tsx";`,
                  `export { mapProduct } from "/@fs/${src}services/apiProductMapper.ts";`,
                ].join("\n");
              }
            },
          },
        ],
      })
    ).module;
  } finally {
    if (storage) Object.defineProperty(globalThis, "sessionStorage", storage);
    else delete globalThis.sessionStorage;
  }
}

const {
  api: pageTestApi,
  merchantStockAlert,
  MerchantDashboardPage,
  MerchantsPage,
  SettingsPage,
  InventoryPage,
  InventoryAdjustModal,
  mapProduct,
} = await loadManagementPages();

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

test("issue #177 managementHelpers: formatMerchantFulfillmentSummary handles all statuses and pickup counts truthfully", () => {
  // ACTIVE
  assert.deepEqual(
    managementHelpers.formatMerchantFulfillmentSummary({
      status: "ACTIVE",
      pickupPointCount: 0,
    }),
    { label: "全国快递直发", paused: false },
  );
  assert.deepEqual(
    managementHelpers.formatMerchantFulfillmentSummary({
      status: "ACTIVE",
      pickupPointCount: 3,
    }),
    { label: "3 家自提门店", paused: false },
  );

  // SUSPENDED (counterexample for #177: must NEVER display "待准入开通")
  const suspendedNoPickup = managementHelpers.formatMerchantFulfillmentSummary({
    status: "SUSPENDED",
    pickupPointCount: 0,
  });
  assert.deepEqual(suspendedNoPickup, {
    label: "全国快递直发（已暂停）",
    paused: true,
  });
  assert.ok(!suspendedNoPickup.label.includes("待准入开通"));

  assert.deepEqual(
    managementHelpers.formatMerchantFulfillmentSummary({
      status: "SUSPENDED",
      pickupPointCount: 2,
    }),
    { label: "2 家自提门店（已暂停）", paused: true },
  );

  // PENDING and raw backend APPLIED
  assert.deepEqual(
    managementHelpers.formatMerchantFulfillmentSummary({
      status: "PENDING",
      pickupPointCount: 0,
    }),
    { label: "待准入开通", paused: false },
  );
  assert.deepEqual(
    managementHelpers.formatMerchantFulfillmentSummary({
      status: "APPLIED",
      pickupPointCount: undefined,
    }),
    { label: "待准入开通", paused: false },
  );
  assert.deepEqual(
    managementHelpers.formatMerchantFulfillmentSummary({
      status: "PENDING",
      pickupPointCount: 1,
    }),
    { label: "1 家自提门店（待准入）", paused: false },
  );

  // REJECTED (distinct from 待准入开通)
  assert.deepEqual(
    managementHelpers.formatMerchantFulfillmentSummary({
      status: "REJECTED",
      pickupPointCount: 0,
    }),
    { label: "未开通（已驳回）", paused: false },
  );
  assert.deepEqual(
    managementHelpers.formatMerchantFulfillmentSummary({
      status: "REJECTED",
      pickupPointCount: 1,
    }),
    { label: "1 家自提门店（已驳回）", paused: false },
  );

  // Invalid / negative pickupPointCount sanitized safely
  assert.deepEqual(
    managementHelpers.formatMerchantFulfillmentSummary({
      status: "SUSPENDED",
      pickupPointCount: -2,
    }),
    { label: "全国快递直发（已暂停）", paused: true },
  );
});

test("issue #177 MerchantsPage SSR: suspended merchants never show 待准入开通", () => {
  const suspendedMerchants = [
    {
      id: "mer_susp_1",
      name: "暂停快递商家",
      owner: "账号 A",
      category: "五金工具",
      status: "SUSPENDED",
      sellerType: "MERCHANT",
      products: 12,
      paidAmount: 0,
      pickupPointCount: 0,
      joinedAt: "2026-10-01",
      logo: "暂",
    },
    {
      id: "mer_susp_2",
      name: "暂停自提商家",
      owner: "账号 B",
      category: "百货",
      status: "SUSPENDED",
      sellerType: "FACTORY",
      products: 5,
      paidAmount: 1000,
      pickupPointCount: 2,
      joinedAt: "2026-10-02",
      logo: "提",
    },
  ];
  const html = renderToStaticMarkup(
    React.createElement(MerchantsPage, { merchants: suspendedMerchants }),
  );
  assert.ok(html.includes("全国快递直发（已暂停）"));
  assert.ok(html.includes("2 家自提门店（已暂停）"));
  assert.ok(!html.includes("待准入开通"));
});

test("issue #178 domainLabels & SettingsPage: PII rotation and every backend audit command/target are localized and grouped", () => {
  // Specific #178 regression checks
  assert.equal(
    domainLabels.humanizeAuditCommand("ReencryptSensitiveAggregates"),
    "敏感数据在线重加密轮换",
  );
  assert.equal(
    domainLabels.humanizeAuditTarget("AggregateSnapshot"),
    "敏感聚合快照",
  );
  assert.equal(
    domainLabels.classifyAuditGroup("ReencryptSensitiveAggregates"),
    "系统与安全",
  );
  assert.notEqual(
    domainLabels.classifyAuditGroup("ReencryptSensitiveAggregates"),
    "交易与订单",
  );

  // Sibling classification fixes
  assert.equal(domainLabels.classifyAuditGroup("DeleteAccount"), "权限与账号");
  assert.equal(domainLabels.classifyAuditGroup("VerifyBankReceipt"), "财务与开票");
  assert.equal(domainLabels.classifyAuditGroup("ClaimBankPayment"), "财务与开票");
  assert.equal(domainLabels.classifyAuditGroup("WechatPaymentVerified"), "财务与开票");
  assert.equal(domainLabels.classifyAuditGroup("WechatRefundAuthorized"), "财务与开票");
  assert.equal(domainLabels.classifyAuditGroup("WechatRefundVerified"), "财务与开票");
  assert.equal(domainLabels.classifyAuditGroup("WechatRefundAbnormal"), "财务与开票");
  assert.equal(
    domainLabels.classifyAuditGroup("WechatAbnormalRefundResolvedOffline"),
    "财务与开票",
  );
  assert.equal(domainLabels.classifyAuditGroup("RotateSupplierApiKey"), "商家与准入");
  assert.equal(domainLabels.classifyAuditGroup("VerifyLegacyFulfillment"), "商品与类目");
  assert.equal(domainLabels.classifyAuditGroup("VerifyLegacyRestockUnit"), "商品与类目");
  assert.equal(domainLabels.classifyAuditGroup("RecordLegacyStocktake"), "商品与类目");

  // Prototype-key safety on audit humanizers
  assert.equal(domainLabels.humanizeAuditCommand("constructor"), "constructor");
  assert.equal(domainLabels.humanizeAuditTarget("toString"), "toString");
  assert.equal(domainLabels.humanizeAuditTarget(""), "业务对象");

  // Backend parity gate: every CommandId / AuditAction command & AuditEntry targetType must be mapped in Chinese
  const marketCaseDir = fileURLToPath(
    new URL("../../market-case/src/main/java", import.meta.url),
  );
  const commandIdPath = fileURLToPath(
    new URL("../../market-case/src/main/java/com/yifulu/market/cases/CommandId.java", import.meta.url),
  );
  const auditActionPath = fileURLToPath(
    new URL(
      "../../market-domain/src/main/java/com/yifulu/market/domain/operations/model/valobj/AuditAction.java",
      import.meta.url,
    ),
  );
  const walkJava = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return walkJava(full);
      return entry.name.endsWith(".java") ? [full] : [];
    });

  const backendCommands = new Set();
  const commandIdSrc = fs.readFileSync(commandIdPath, "utf8");
  const commandIdBody = commandIdSrc.slice(
    commandIdSrc.indexOf("public enum CommandId"),
    commandIdSrc.indexOf("private static final Map"),
  );
  for (const m of commandIdBody.matchAll(
    /[A-Z0-9_]+\s*\(\s*(?:null|"[^"]+")\s*,\s*"([A-Z][A-Za-z0-9]+)"\s*\)/g,
  )) {
    backendCommands.add(m[1]);
  }
  const auditActionSrc = fs.readFileSync(auditActionPath, "utf8");
  for (const m of auditActionSrc.matchAll(/[A-Z0-9_]+\s*\(\s*"([A-Z][A-Za-z0-9]+)"\s*\)/g)) {
    backendCommands.add(m[1]);
  }

  const backendTargets = new Set(["AggregateSnapshot"]);
  for (const file of walkJava(marketCaseDir)) {
    const src = fs.readFileSync(file, "utf8");
    for (const m of src.matchAll(
      /commandKernel\.(?:write|writeWithIdentity|executeWithReceipt)\s*\(([^;]{1,800})\)/gs,
    )) {
      const clsMatch = m[1].match(/\b([A-Z][A-Za-z0-9]+)\.class\b/);
      if (clsMatch) {
        backendTargets.add(clsMatch[1]);
      }
    }
  }

  assert.ok(backendCommands.size >= 85, `Expected >=85 backend audit commands, got ${backendCommands.size}`);
  const missingCommands = [...backendCommands].filter(
    (cmd) =>
      !Object.prototype.hasOwnProperty.call(domainLabels.AUDIT_COMMAND_LABEL, cmd) ||
      domainLabels.humanizeAuditCommand(cmd) === cmd,
  );
  assert.deepEqual(
    missingCommands,
    [],
    `Unlocalized backend audit commands: ${missingCommands.join(", ")}`,
  );

  const missingTargets = [...backendTargets].filter(
    (tgt) =>
      !Object.prototype.hasOwnProperty.call(domainLabels.AUDIT_TARGET_LABEL, tgt) ||
      domainLabels.humanizeAuditTarget(tgt) === tgt,
  );
  assert.deepEqual(
    missingTargets,
    [],
    `Unlocalized backend audit targets: ${missingTargets.join(", ")}`,
  );

  // Every backend command must classify into one of the filterable AUDIT_GROUPS
  const validGroups = new Set(domainLabels.AUDIT_GROUPS);
  for (const cmd of backendCommands) {
    const group = domainLabels.classifyAuditGroup(cmd);
    assert.ok(validGroups.has(group), `${cmd} classified into unknown group ${group}`);
  }

  // SettingsPage SSR filter dropdown exposes 系统与安全 and preserves 权限与账号
  const settingsHtml = renderToStaticMarkup(
    React.createElement(SettingsPage, {
      isPlatform: true,
      access: {
        kind: "authenticated",
        scope: "platform",
        userId: "usr_admin",
        platformRoles: ["ADMIN"],
        permissions: ["platform.audit.read"],
        memberMerchantIds: [],
      },
    }),
  );
  assert.ok(settingsHtml.includes("系统与安全"));
  assert.ok(settingsHtml.includes("权限与账号"));
});

test("issue #182 managementHelpers & InventoryPage: partial pagination discloses loaded scope and offers quick-load", () => {
  const makeProducts = (count) =>
    Array.from({ length: count }, (_, idx) => ({
      id: `prd_${idx + 1}`,
      title: `测试商品 ${idx + 1}`,
      category: "HARDWARE",
      mode: idx % 4 === 0 ? "clearance" : "wholesale",
      price: 100,
      stock: idx < 3 ? 2 : 40,
      sold: 10,
      status: "PUBLISHED",
      merchantId: "mer_1",
      merchantName: "测试商家",
      stockRestricted: false,
    }));

  const page1 = makeProducts(100);

  // Partial dataset (hasMoreProducts = true)
  const partialAll = managementHelpers.buildInventoryKpiSummary({
    products: page1,
    modeTab: "all",
    warningLine: 5,
    hasMoreProducts: true,
  });
  assert.equal(partialAll.isPartial, true);
  assert.equal(partialAll.loadedTotalCount, 100);
  assert.equal(partialAll.lowStockWarnings, 3);
  assert.equal(partialAll.managedCountTitle, "已加载商品数");
  assert.equal(partialAll.managedCountDisplay, "100+");
  assert.equal(partialAll.allTabCountDisplay, "100+");
  assert.ok(partialAll.partialNotice?.includes("当前仅统计已加载的 100 款商品"));
  assert.ok(partialAll.lowStockNote.includes("仅统计已加载分页"));
  assert.ok(partialAll.availableStockNote?.includes("仅统计已加载 100 款"));
  assert.ok(partialAll.totalSoldNote?.includes("仅统计已加载 100 款"));
  assert.ok(partialAll.managedCountNote.includes("还有更多"));

  // Partial dataset on filtered modeTab avoids speculative "+" on filtered subset count
  const partialWholesale = managementHelpers.buildInventoryKpiSummary({
    products: page1,
    modeTab: "wholesale",
    warningLine: 5,
    hasMoreProducts: true,
  });
  assert.equal(partialWholesale.scopedCount, 75);
  assert.equal(partialWholesale.managedCountDisplay, "75");
  assert.ok(partialWholesale.partialNotice?.includes("100 款商品"));

  // Complete dataset (hasMoreProducts = false): exact totals, zero partial warning noise
  const complete = managementHelpers.buildInventoryKpiSummary({
    products: page1,
    modeTab: "all",
    warningLine: 5,
    hasMoreProducts: false,
  });
  assert.equal(complete.isPartial, false);
  assert.equal(complete.managedCountTitle, "在管商品数");
  assert.equal(complete.managedCountDisplay, "100");
  assert.equal(complete.allTabCountDisplay, "100");
  assert.equal(complete.partialNotice, null);
  assert.equal(complete.availableStockNote, null);
  assert.equal(complete.totalSoldNote, null);
  assert.equal(complete.lowStockNote, "≤ 5 / 起批量 · 不含整批清仓");
  assert.equal(complete.managedCountNote, "批发 75 · 清仓 25");

  // Restricted inventory permission keeps honest restriction notes
  const restricted = managementHelpers.buildInventoryKpiSummary({
    products: page1.slice(0, 5).map((p) => ({ ...p, stockRestricted: true })),
    modeTab: "all",
    warningLine: 5,
    hasMoreProducts: true,
  });
  assert.equal(restricted.allRestricted, true);
  assert.equal(restricted.availableStockNote, "无库存查看权限");
  assert.equal(restricted.lowStockNote, "无库存查看权限");
  assert.equal(restricted.totalSoldNote, "无库存查看权限");

  // SSR render with hasMoreProducts = true shows top notice + quick-load button + partial KPIs
  const partialHtml = renderToStaticMarkup(
    React.createElement(InventoryPage, {
      products: page1,
      hasMoreProducts: true,
      loadingMoreProducts: false,
      onLoadMoreProducts: () => undefined,
    }),
  );
  assert.ok(partialHtml.includes("当前仅统计已加载的 100 款商品"));
  assert.ok(partialHtml.includes("立即加载更多商品"));
  assert.ok(partialHtml.includes("已加载商品数"));
  assert.ok(partialHtml.includes("100+"));
  assert.ok(partialHtml.includes("仅统计已加载分页"));

  // SSR render with hasMoreProducts = false shows exact totals without partial banner
  const completeHtml = renderToStaticMarkup(
    React.createElement(InventoryPage, {
      products: page1.slice(0, 20),
      hasMoreProducts: false,
      loadingMoreProducts: false,
      onLoadMoreProducts: () => undefined,
    }),
  );
  assert.ok(!completeHtml.includes("当前仅统计已加载"));
  assert.ok(!completeHtml.includes("立即加载更多商品"));
  assert.ok(completeHtml.includes("在管商品数"));
});

test("issue #330 InventoryPage & managementConsole: dropship adjustability, TAKE_ALL exclusion, and minOrderQty warning line", (t) => {
  t.mock.method(pageTestApi, "isLive", () => true);

  const merchantAccess = {
    kind: "authenticated",
    scope: "merchant",
    userId: "usr_m1",
    merchantId: "mer_1",
    merchantState: "ACTIVE",
    isMerchantOwner: true,
    merchantRoles: ["OWNER"],
    permissions: ["merchant.inventory.read", "merchant.inventory.adjust"],
  };

  const dropshipWholesaleLow = {
    id: "off_drop_low",
    stockId: "off_drop_low",
    title: "代发胶带批发",
    skuCode: "SKU-TAPE-SELF-DROP",
    category: "PACKAGING",
    mode: "wholesale",
    price: 35,
    stock: 15,
    sold: 10,
    minOrderQty: 20,
    purchaseStep: 5,
    unit: "箱",
    stockSource: "DROPSHIP",
    fulfillmentMode: "SUPPLIER_DROPSHIP",
    replenishable: true,
    refundRestockQuota: 0,
    status: "PUBLISHED",
    merchantId: "mer_1",
    merchantName: "自营商家",
    cover: "胶",
    accent: "orange",
    updatedAt: "2026-12-07",
  };
  const dropshipWholesaleOk = {
    ...dropshipWholesaleLow,
    id: "off_drop_ok",
    stockId: "off_drop_ok",
    title: "代发手套批发",
    skuCode: "SKU-GLOVE-DROP",
    minOrderQty: 10,
    stock: 11,
    replenishable: undefined,
  };
  const wholesaleMin10Low = {
    ...dropshipWholesaleLow,
    id: "off_self_low",
    stockId: "off_self_low",
    title: "自营阀件起批10",
    skuCode: "SKU-VALVE-10",
    stockSource: "SELF",
    fulfillmentMode: "COMPANY_WAREHOUSE",
    minOrderQty: 10,
    stock: 9,
  };
  const wholesaleMin1AtBase = {
    ...wholesaleMin10Low,
    id: "off_self_min1",
    stockId: "off_self_min1",
    title: "自营单件起批",
    minOrderQty: 1,
    stock: 5,
  };
  const wholesaleMin1AboveBase = {
    ...wholesaleMin1AtBase,
    id: "off_self_min1_ok",
    stockId: "off_self_min1_ok",
    stock: 6,
  };
  const takeAllClearance1 = {
    id: "lot_take_all_1",
    stockId: "lot_take_all_1",
    title: "整批买断撤场货架",
    category: "FIXTURE",
    mode: "clearance",
    saleMode: "TAKE_ALL",
    price: 8800,
    stock: 1,
    sold: 0,
    replenishable: false,
    refundRestockQuota: 0,
    status: "PUBLISHED",
    merchantId: "mer_1",
    merchantName: "自营商家",
    cover: "整",
    accent: "ice",
    updatedAt: "2026-12-07",
  };
  const takeAllClearanceWithQuota = {
    ...takeAllClearance1,
    id: "lot_take_all_quota",
    stockId: "lot_take_all_quota",
    title: "整批买断退货返仓批次",
    stock: 0,
    sold: 1,
    refundRestockQuota: 1,
  };
  const pieceClearanceLow = {
    ...takeAllClearance1,
    id: "lot_piece_low",
    stockId: "lot_piece_low",
    title: "按件清仓托盘",
    saleMode: "PIECE",
    stock: 5,
    sold: 3,
    refundRestockQuota: 2,
  };
  const pieceClearanceOk = {
    ...pieceClearanceLow,
    id: "lot_piece_ok",
    stockId: "lot_piece_ok",
    stock: 6,
    refundRestockQuota: 0,
  };

  // 1. Domain adjustability rules: DROPSHIP wholesale is freely adjustable; TAKE_ALL without quota stays disabled
  assert.equal(
    managementHelpers.getInventoryAdjustDisableReason(dropshipWholesaleLow, true),
    undefined,
  );
  assert.equal(
    managementHelpers.getInventoryAdjustDisableReason(dropshipWholesaleOk, true),
    undefined,
  );
  assert.equal(
    managementHelpers.getInventoryAdjustDisableReason(pieceClearanceOk, true),
    undefined,
  );
  assert.equal(
    managementHelpers.getInventoryAdjustDisableReason(takeAllClearance1, true),
    "整批买断清仓批次固定为 1 批，不支持增减件数",
  );
  assert.equal(
    managementHelpers.getInventoryAdjustDisableReason(takeAllClearanceWithQuota, true),
    undefined,
  );
  assert.equal(
    managementHelpers.getInventoryAdjustDisableReason(dropshipWholesaleLow, false),
    "当前账号无库存盘点调整权限",
  );
  assert.equal(
    managementHelpers.getInventoryAdjustDisableReason(
      { ...dropshipWholesaleLow, stockRestricted: true },
      true,
    ),
    "当前账号无库存读取与盘点权限",
  );

  // 2. Adjustment validation: DROPSHIP wholesale allows add & sub without quota; clearance add is quota-gated
  assert.equal(managementHelpers.isQuotaOnlyRestock(dropshipWholesaleLow), false);
  assert.equal(managementHelpers.isQuotaOnlyRestock(dropshipWholesaleOk), false);
  assert.equal(
    managementHelpers.isQuotaOnlyRestock({ ...dropshipWholesaleLow, replenishable: false }),
    true,
  );
  assert.equal(managementHelpers.isQuotaOnlyRestock(pieceClearanceLow), true);
  assert.equal(managementHelpers.canReduceInventoryStock(dropshipWholesaleLow), true);
  assert.equal(managementHelpers.canReduceInventoryStock(pieceClearanceLow), true);
  assert.equal(managementHelpers.canReduceInventoryStock(takeAllClearance1), false);

  assert.equal(
    managementHelpers.validateInventoryAdjustment({
      product: dropshipWholesaleLow,
      direction: "add",
      quantity: 10,
      reason: "日常入库补货",
    }),
    null,
  );
  assert.equal(
    managementHelpers.validateInventoryAdjustment({
      product: dropshipWholesaleLow,
      direction: "sub",
      quantity: 5,
      reason: "线下出库核减",
    }),
    null,
  );
  assert.equal(
    managementHelpers.validateInventoryAdjustment({
      product: pieceClearanceOk,
      direction: "add",
      quantity: 1,
      reason: "退货验收入库",
    }),
    "回补数量超过本商品的退款返仓额度",
  );
  assert.equal(
    managementHelpers.validateInventoryAdjustment({
      product: pieceClearanceLow,
      direction: "add",
      quantity: 2,
      reason: "退货验收入库",
    }),
    null,
  );
  assert.equal(
    managementHelpers.validateInventoryAdjustment({
      product: pieceClearanceOk,
      direction: "sub",
      quantity: 2,
      reason: "线下出库核减",
    }),
    null,
  );
  assert.equal(
    managementHelpers.validateInventoryAdjustment({
      product: takeAllClearanceWithQuota,
      direction: "add",
      quantity: 1,
      reason: "退货验收入库",
    }),
    null,
  );
  assert.equal(
    managementHelpers.validateInventoryAdjustment({
      product: takeAllClearance1,
      direction: "sub",
      quantity: 1,
      reason: "线下出库核减",
    }),
    "整批买断清仓批次固定为 1 批，不支持出库核减",
  );

  // 3. Per-product warning line & low-stock / sufficient predicates
  assert.equal(managementHelpers.resolveProductWarningLine(takeAllClearance1, 5), null);
  assert.equal(managementHelpers.resolveProductWarningLine(dropshipWholesaleLow, 5), 20);
  assert.equal(managementHelpers.resolveProductWarningLine(wholesaleMin10Low, 5), 10);
  assert.equal(managementHelpers.resolveProductWarningLine(wholesaleMin1AtBase, 5), 5);
  assert.equal(managementHelpers.resolveProductWarningLine(pieceClearanceLow, 5), 5);

  assert.equal(managementHelpers.isProductLowStock(takeAllClearance1, 5), false);
  assert.equal(managementHelpers.isProductStockSufficient(takeAllClearance1, 5), true);
  assert.equal(managementHelpers.isProductLowStock(takeAllClearanceWithQuota, 5), false);
  assert.equal(managementHelpers.isProductStockSufficient(takeAllClearanceWithQuota, 5), false);

  assert.equal(managementHelpers.isProductLowStock(dropshipWholesaleLow, 5), true);
  assert.equal(managementHelpers.isProductStockSufficient(dropshipWholesaleLow, 5), false);
  assert.equal(managementHelpers.isProductLowStock(dropshipWholesaleOk, 5), false);
  assert.equal(managementHelpers.isProductStockSufficient(dropshipWholesaleOk, 5), true);

  assert.equal(managementHelpers.isProductLowStock(wholesaleMin10Low, 5), true);
  assert.equal(
    managementHelpers.isProductLowStock({ ...wholesaleMin10Low, stock: 10 }, 5),
    true,
  );
  assert.equal(
    managementHelpers.isProductLowStock({ ...wholesaleMin10Low, stock: 11 }, 5),
    false,
  );
  assert.equal(managementHelpers.isProductLowStock(wholesaleMin1AtBase, 5), true);
  assert.equal(managementHelpers.isProductLowStock(wholesaleMin1AboveBase, 5), false);
  assert.equal(managementHelpers.isProductLowStock(pieceClearanceLow, 5), true);
  assert.equal(managementHelpers.isProductLowStock(pieceClearanceOk, 5), false);

  // 4. KPI summary excludes TAKE_ALL clearance and uses minOrderQty for wholesale
  const catalog = [
    dropshipWholesaleLow, // low: 15 <= 20
    dropshipWholesaleOk, // ok: 11 > 10
    wholesaleMin10Low, // low: 9 <= 10
    wholesaleMin1AtBase, // low: 5 <= 5
    wholesaleMin1AboveBase, // ok: 6 > 5
    takeAllClearance1, // exempt TAKE_ALL (stock=1)
    takeAllClearanceWithQuota, // exempt TAKE_ALL (stock=0)
    pieceClearanceLow, // low: 5 <= 5
    pieceClearanceOk, // ok: 6 > 5
  ];
  const kpiAll = managementHelpers.buildInventoryKpiSummary({
    products: catalog,
    modeTab: "all",
    warningLine: 5,
    hasMoreProducts: false,
  });
  assert.equal(kpiAll.lowStockWarnings, 4);
  assert.equal(kpiAll.lowStockNote, "≤ 5 / 起批量 · 不含整批清仓");

  const kpiClearance = managementHelpers.buildInventoryKpiSummary({
    products: [takeAllClearance1, { ...takeAllClearance1, id: "lot_take_all_2" }],
    modeTab: "clearance",
    warningLine: 5,
    hasMoreProducts: false,
  });
  assert.equal(kpiClearance.lowStockWarnings, 0);

  // 5. apiProductMapper maps inventory.replenishable accurately for dropship wholesale & clearance
  const mappedDropship = mapProduct(
    {
      id: "lst_drop_1",
      targetId: "off_drop_1",
      stockId: "off_drop_1",
      merchantId: "mer_1",
      scene: "WHOLESALE",
      state: "PUBLISHED",
      version: 1,
    },
    {
      id: "off_drop_1",
      title: "代发胶带",
      category: "PACKAGING",
      minOrderQty: 20,
      purchaseStep: 5,
      unit: "箱",
      skuCode: "SKU-TAPE-SELF-DROP",
      fulfillmentMode: "SUPPLIER_DROPSHIP",
      tiers: [{ threshold: 20, unitPriceCents: 3500 }],
    },
    {
      id: "off_drop_1",
      merchantId: "mer_1",
      onHand: 30,
      reserved: 0,
      sold: 0,
      replenishable: true,
      refundRestockQuota: 0,
      frozenLegacyRestockQuota: 0,
      version: 2,
    },
    "自营商家",
    0,
  );
  assert.equal(mappedDropship.stockSource, "DROPSHIP");
  assert.equal(mappedDropship.replenishable, true);

  const mappedClearance = mapProduct(
    {
      id: "lst_clr_1",
      targetId: "lot_clr_1",
      stockId: "lot_clr_1",
      merchantId: "mer_1",
      scene: "CLEARANCE",
      state: "PUBLISHED",
      version: 1,
    },
    {
      id: "lot_clr_1",
      title: "整批撤场清仓",
      category: "FIXTURE",
      saleMode: "TAKE_ALL",
      unitOrLotPriceCents: 880000,
    },
    {
      id: "lot_clr_1",
      merchantId: "mer_1",
      onHand: 1,
      reserved: 0,
      sold: 0,
      replenishable: false,
      refundRestockQuota: 0,
      frozenLegacyRestockQuota: 0,
      version: 1,
    },
    "自营商家",
    1,
  );
  assert.equal(mappedClearance.replenishable, false);
  assert.equal(mappedClearance.saleMode, "TAKE_ALL");

  // 6. InventoryPage SSR: dropship adjust enabled, TAKE_ALL shows 整批固定 without warning-text, minOrderQty warning line shown
  const pageHtml = renderToStaticMarkup(
    React.createElement(InventoryPage, {
      products: [dropshipWholesaleLow, takeAllClearance1, pieceClearanceOk],
      access: merchantAccess,
    }),
  );
  assert.ok(!pageHtml.includes("代发商品由合作供应商管理库存"));
  assert.ok(pageHtml.includes("合作供应商代发"));
  assert.ok(pageHtml.includes("低库存预警（≤ 预警线）"));
  assert.ok(pageHtml.includes("整批固定"));
  assert.ok(pageHtml.includes("按起批量"));
  assert.ok(pageHtml.includes('<b class="warning-text">15</b>'));
  assert.ok(!pageHtml.includes('<b class="warning-text">1</b>'));
  assert.ok(pageHtml.includes('<b class="warn-text">1</b>'));
  assert.ok(pageHtml.includes("≤ 5 / 起批量 · 不含整批清仓"));
  // Dropship row has an enabled 调整库存 button (no disabled attribute), while TAKE_ALL row keeps its disabled reason
  assert.ok(pageHtml.includes('<button type="button" class="link-button">调整库存</button>'));
  assert.ok(
    pageHtml.includes(
      'disabled="" title="整批买断清仓批次固定为 1 批，不支持增减件数">调整库存</button>',
    ),
  );

  // 7. InventoryAdjustModal SSR: DROPSHIP wholesale enables both +入库 and -出库; PIECE without quota defaults to -出库; TAKE_ALL disables -出库
  const dropshipModalHtml = renderToStaticMarkup(
    React.createElement(InventoryAdjustModal, {
      target: dropshipWholesaleLow,
      onClose: () => undefined,
    }),
  );
  assert.ok(dropshipModalHtml.includes("+ 入库增加"));
  assert.ok(dropshipModalHtml.includes("- 出库核减"));
  assert.ok(!dropshipModalHtml.includes("disabled=\"\""));

  const pieceNoQuotaModalHtml = renderToStaticMarkup(
    React.createElement(InventoryAdjustModal, {
      target: pieceClearanceOk,
      onClose: () => undefined,
    }),
  );
  assert.ok(pieceNoQuotaModalHtml.includes('class="selected">- 出库核减</button>'));
  assert.ok(pieceNoQuotaModalHtml.includes('value="线下出库核减"'));

  const takeAllModalHtml = renderToStaticMarkup(
    React.createElement(InventoryAdjustModal, {
      target: takeAllClearanceWithQuota,
      onClose: () => undefined,
    }),
  );
  assert.ok(
    takeAllModalHtml.includes(
      'disabled="" title="整批买断清仓批次固定为 1 批，不支持出库核减"',
    ),
  );
});

test("issue #330 InventoryPage interactive: dropship add/sub submit and per-product low-stock filter", async (t) => {
  t.mock.method(pageTestApi, "isLive", () => true);
  const adjustCalls = [];
  t.mock.method(pageTestApi, "adjustInventory", async (product, delta, reason) => {
    adjustCalls.push({ id: product.id, delta, reason });
    return { ...product, stock: product.stock + delta };
  });

  const merchantAccess = {
    kind: "authenticated",
    scope: "merchant",
    userId: "usr_m1",
    merchantId: "mer_1",
    merchantState: "ACTIVE",
    isMerchantOwner: true,
    merchantRoles: ["OWNER"],
    permissions: ["merchant.inventory.read", "merchant.inventory.adjust"],
  };
  const dropshipWholesaleLow = {
    id: "off_drop_low",
    stockId: "off_drop_low",
    title: "代发胶带批发",
    skuCode: "SKU-TAPE-SELF-DROP",
    category: "PACKAGING",
    mode: "wholesale",
    price: 35,
    stock: 15,
    sold: 10,
    minOrderQty: 20,
    purchaseStep: 5,
    unit: "箱",
    stockSource: "DROPSHIP",
    fulfillmentMode: "SUPPLIER_DROPSHIP",
    replenishable: true,
    refundRestockQuota: 0,
    status: "PUBLISHED",
    merchantId: "mer_1",
    merchantName: "自营商家",
    cover: "胶",
    accent: "orange",
    updatedAt: "2026-12-07",
  };
  const takeAllClearance1 = {
    id: "lot_take_all_1",
    stockId: "lot_take_all_1",
    title: "整批买断撤场货架",
    category: "FIXTURE",
    mode: "clearance",
    saleMode: "TAKE_ALL",
    price: 8800,
    stock: 1,
    sold: 0,
    replenishable: false,
    refundRestockQuota: 0,
    status: "PUBLISHED",
    merchantId: "mer_1",
    merchantName: "自营商家",
    cover: "整",
    accent: "ice",
    updatedAt: "2026-12-07",
  };
  const pieceClearanceOk = {
    ...takeAllClearance1,
    id: "lot_piece_ok",
    stockId: "lot_piece_ok",
    title: "按件清仓托盘",
    saleMode: "PIECE",
    stock: 6,
    sold: 3,
    refundRestockQuota: 0,
  };

  const { createRoot } = admin("react-dom/client");
  const { act } = React;
  class MiniNode extends EventTarget {
    constructor(nodeType, ownerDocument) {
      super();
      this.nodeType = nodeType;
      this.ownerDocument = ownerDocument;
      this.parentNode = null;
      this.childNodes = [];
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(child, ref) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      const idx = ref ? this.childNodes.indexOf(ref) : -1;
      if (idx >= 0) this.childNodes.splice(idx, 0, child);
      else this.childNodes.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
  }
  class MiniText extends MiniNode {
    constructor(text, doc) {
      super(3, doc);
      this.nodeValue = String(text ?? "");
    }
    get textContent() {
      return this.nodeValue;
    }
  }
  class MiniElement extends MiniNode {
    constructor(tag, doc) {
      super(1, doc);
      this.tagName = String(tag).toUpperCase();
      this.style = {};
      this.disabled = false;
      this.value = "";
      this.attributes = new Map();
    }
    setAttribute(k, v) {
      const key = String(k).toLowerCase();
      this.attributes.set(key, String(v));
      if (key === "disabled") this.disabled = true;
    }
    removeAttribute(k) {
      const key = String(k).toLowerCase();
      this.attributes.delete(key);
      if (key === "disabled") this.disabled = false;
    }
    focus() {}
    querySelectorAll() {
      return [];
    }
    get options() {
      return this.childNodes.filter((n) => n.tagName === "OPTION");
    }
    get textContent() {
      return this.childNodes.map((n) => n.textContent ?? "").join("");
    }
    set textContent(v) {
      this.childNodes = v ? [new MiniText(v, this.ownerDocument)] : [];
    }
    findAll(predicate) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.childNodes) {
          if (ch.nodeType === 1) {
            if (predicate(ch)) out.push(ch);
            walk(ch);
          }
        }
      };
      walk(this);
      return out;
    }
  }

  const host = new EventTarget();
  host.HTMLIFrameElement = class {};
  const doc = Object.assign(new EventTarget(), {
    nodeType: 9,
    defaultView: host,
    activeElement: null,
    createElement: (tag) => new MiniElement(tag, doc),
    createElementNS: (_ns, tag) => new MiniElement(tag, doc),
    createTextNode: (txt) => new MiniText(txt, doc),
    createComment: (txt) => new MiniText(txt, doc),
  });
  doc.body = new MiniElement("body", doc);
  const container = new MiniElement("div", doc);
  doc.body.appendChild(container);
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  const prevHtmlEl = globalThis.HTMLElement;
  globalThis.window = host;
  globalThis.document = doc;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.HTMLElement = MiniElement;
  const root = createRoot(container);
  t.after(() => {
    act(() => root.unmount());
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevAct === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    else globalThis.IS_REACT_ACT_ENVIRONMENT = prevAct;
    if (prevHtmlEl === undefined) delete globalThis.HTMLElement;
    else globalThis.HTMLElement = prevHtmlEl;
  });

  const updatedProducts = [];
  const reactProps = (el) => {
    const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
    return key ? el[key] : undefined;
  };

  act(() => {
    root.render(
      React.createElement(InventoryPage, {
        products: [dropshipWholesaleLow, takeAllClearance1, pieceClearanceOk],
        access: merchantAccess,
        onProductUpdated: (p) => updatedProducts.push(p),
      }),
    );
  });

  // 1. Filter to 库存预警: only dropshipWholesaleLow (15 <= 20) matches; TAKE_ALL (1) and PIECE (6) excluded
  const [filterSelect] = container.findAll((el) => el.tagName === "SELECT");
  assert.ok(filterSelect, "expected stock filter select");
  act(() => {
    reactProps(filterSelect).onChange({ target: { value: "库存预警" } });
  });
  assert.ok(container.textContent.includes("代发胶带批发"));
  assert.ok(!container.textContent.includes("整批买断撤场货架"));
  assert.ok(!container.textContent.includes("按件清仓托盘"));

  // 2. Filter to 库存充足: TAKE_ALL (stock=1) and PIECE (stock=6) included; dropship (15 <= 20) excluded
  act(() => {
    reactProps(filterSelect).onChange({ target: { value: "库存充足" } });
  });
  assert.ok(!container.textContent.includes("代发胶带批发"));
  assert.ok(container.textContent.includes("整批买断撤场货架"));
  assert.ok(container.textContent.includes("按件清仓托盘"));

  // 3. Reset to 全部库存, click 调整库存 on DROPSHIP wholesale row, submit +10
  act(() => {
    reactProps(filterSelect).onChange({ target: { value: "全部库存" } });
  });
  const adjustButtons = container.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "调整库存",
  );
  assert.equal(adjustButtons.length, 3);
  assert.equal(Boolean(reactProps(adjustButtons[0])?.disabled), false);
  assert.equal(Boolean(reactProps(adjustButtons[1])?.disabled), true);

  act(() => {
    reactProps(adjustButtons[0]).onClick({ preventDefault() {}, stopPropagation() {} });
  });
  assert.ok(container.textContent.includes("调整商品库存 · 代发胶带批发"));

  const [addForm] = container.findAll((el) => el.tagName === "FORM");
  assert.ok(addForm, "expected adjust modal form");
  await act(async () => {
    await reactProps(addForm).onSubmit({ preventDefault() {} });
  });
  assert.equal(adjustCalls.length, 1);
  assert.deepEqual(adjustCalls[0], {
    id: "off_drop_low",
    delta: 10,
    reason: "日常入库补货",
  });
  assert.equal(updatedProducts[0].stock, 25);

  // 4. Re-open modal on DROPSHIP wholesale row, switch to - 出库核减, set qty=5, submit -5
  act(() => {
    reactProps(adjustButtons[0]).onClick({ preventDefault() {}, stopPropagation() {} });
  });
  const [subBtn] = container.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("出库核减"),
  );
  assert.ok(subBtn, "expected - 出库核减 button");
  assert.equal(Boolean(reactProps(subBtn)?.disabled), false);
  act(() => {
    reactProps(subBtn).onClick({ preventDefault() {}, stopPropagation() {} });
  });
  const [qtyInput] = container.findAll(
    (el) => el.tagName === "INPUT" && reactProps(el)?.type === "number",
  );
  assert.ok(qtyInput, "expected quantity input");
  act(() => {
    reactProps(qtyInput).onChange({ target: { value: "5" } });
  });
  const [subForm] = container.findAll((el) => el.tagName === "FORM");
  await act(async () => {
    await reactProps(subForm).onSubmit({ preventDefault() {} });
  });
  assert.equal(adjustCalls.length, 2);
  assert.deepEqual(adjustCalls[1], {
    id: "off_drop_low",
    delta: -5,
    reason: "线下出库核减",
  });
  assert.equal(updatedProducts[1].stock, 10);
});

test("issue #299 & #300 merchantStockAlert: spatial pagination states and synchronous summary reconciliation", () => {
  const makeCatalog = (count, stockFn = () => 40) =>
    Array.from({ length: count }, (_, idx) => ({
      id: `prd_alert_${idx + 1}`,
      title: `预警测试商品 ${idx + 1}`,
      category: "HARDWARE",
      mode: "wholesale",
      price: 88,
      stock: stockFn(idx),
      sold: 5,
      status: "PUBLISHED",
      merchantId: "mer_1",
      merchantName: "测试商家",
      cover: "测",
      accent: "blue",
      updatedAt: "2026-12-04",
      stockRestricted: false,
    }));

  const page1Healthy = makeCatalog(100, () => 25);

  // Forbidden inventory read permission
  const forbiddenLive = merchantStockAlert.resolveMerchantStockAlertState({
    live: true,
    canInventory: false,
    products: page1Healthy,
    summaryLowStockItems: undefined,
    hasMoreProducts: true,
  });
  assert.equal(forbiddenLive.kind, "forbidden");
  assert.equal(forbiddenLive.headerCount, "—");
  assert.equal(forbiddenLive.title, "无库存读取权限");
  assert.equal(forbiddenLive.primaryAction, null);

  // #299 core counterexample: summaryLowStockItems = 1 on page 2 while page 1 (100 items) has 0 low-stock
  const spatialMismatch = merchantStockAlert.resolveMerchantStockAlertState({
    live: true,
    canInventory: true,
    products: page1Healthy,
    summaryLowStockItems: 1,
    hasMoreProducts: true,
  });
  assert.equal(spatialMismatch.kind, "unloaded_alerts");
  assert.equal(spatialMismatch.headerCount, 1);
  assert.equal(spatialMismatch.unloadedLowStockCount, 1);
  assert.notEqual(spatialMismatch.title, "库存充足");
  assert.equal(spatialMismatch.title, "仍有 1 款预警商品位于未加载分页");
  assert.ok(spatialMismatch.desc.includes("当前仅扫描已加载的 100 款商品"));
  assert.equal(spatialMismatch.primaryAction, "load_more");

  // Summary reports low stock > 0 but no more listing pages remain -> navigate to inventory
  const standaloneStockAlert = merchantStockAlert.resolveMerchantStockAlertState({
    live: true,
    canInventory: true,
    products: page1Healthy.slice(0, 10),
    summaryLowStockItems: 2,
    hasMoreProducts: false,
  });
  assert.equal(standaloneStockAlert.kind, "unloaded_alerts");
  assert.equal(standaloneStockAlert.title, "存在 2 款低库存预警记录");
  assert.equal(standaloneStockAlert.primaryAction, "navigate_inventory");

  // Summary missing/pending while partial page loaded -> never claim universal 库存充足
  const partialUnknownSummary = merchantStockAlert.resolveMerchantStockAlertState({
    live: true,
    canInventory: true,
    products: page1Healthy,
    summaryLowStockItems: null,
    hasMoreProducts: true,
  });
  assert.equal(partialUnknownSummary.kind, "partial_clean");
  assert.equal(partialUnknownSummary.headerCount, "—");
  assert.equal(partialUnknownSummary.title, "已加载商品暂无低库存");
  assert.equal(partialUnknownSummary.primaryAction, "load_more");

  // Authoritative summary = 0 -> honest 库存充足 even with multiple product pages
  const authoritativeClean = merchantStockAlert.resolveMerchantStockAlertState({
    live: true,
    canInventory: true,
    products: page1Healthy,
    summaryLowStockItems: 0,
    hasMoreProducts: true,
  });
  assert.equal(authoritativeClean.kind, "sufficient");
  assert.equal(authoritativeClean.headerCount, 0);
  assert.equal(authoritativeClean.title, "库存充足");
  assert.equal(authoritativeClean.primaryAction, null);

  // Mixed: 1 loaded low-stock item on page 1 + 2 more on unloaded pages
  const mixedList = merchantStockAlert.resolveMerchantStockAlertState({
    live: true,
    canInventory: true,
    products: [{ ...page1Healthy[0], stock: 3 }, ...page1Healthy.slice(1)],
    summaryLowStockItems: 3,
    hasMoreProducts: true,
  });
  assert.equal(mixedList.kind, "list");
  assert.equal(mixedList.items.length, 1);
  assert.equal(mixedList.unloadedLowStockCount, 2);
  assert.equal(mixedList.desc, "另有 2 款预警商品位于未加载分页");
  assert.equal(mixedList.primaryAction, "load_more");

  // #300 pure delta reconciliation across restock (2 -> 12) and deduction (12 -> 5 -> 6)
  const baseSummary = {
    scope: "merchant",
    merchantId: "mer_1",
    window: "7d",
    generatedAt: "2026-12-04T08:00:00Z",
    windowStart: "2026-11-28",
    lowStockItems: 1,
  };
  const prevLow = { ...page1Healthy[0], stock: 2 };
  const restocked = { ...prevLow, stock: 12 };
  const afterRestock = merchantStockAlert.reconcileMerchantLowStockSummary({
    summary: baseSummary,
    previousProduct: prevLow,
    updatedProduct: restocked,
  });
  assert.equal(afterRestock.lowStockItems, 0);

  const deductedBoundary = { ...restocked, stock: 5 };
  const afterDeduct = merchantStockAlert.reconcileMerchantLowStockSummary({
    summary: afterRestock,
    previousProduct: restocked,
    updatedProduct: deductedBoundary,
  });
  assert.equal(afterDeduct.lowStockItems, 1);

  // Restricted or cross-merchant updates never mutate summary
  assert.equal(
    merchantStockAlert.reconcileMerchantLowStockSummary({
      summary: baseSummary,
      previousProduct: { ...prevLow, stockRestricted: true },
      updatedProduct: restocked,
    }),
    baseSummary,
  );
  assert.equal(
    merchantStockAlert.reconcileMerchantLowStockSummary({
      summary: baseSummary,
      previousProduct: { ...prevLow, merchantId: "mer_other" },
      updatedProduct: { ...restocked, merchantId: "mer_other" },
    }),
    baseSummary,
  );
});

test("issue #299 MerchantDashboardPage & App.tsx: >100 products unloaded alert never renders 库存充足, triggers onLoadMoreProducts, and renders page-2 item", (t) => {
  t.mock.method(pageTestApi, "isLive", () => true);

  const appSrc = fs.readFileSync(
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../clients/admin-web/src/App.tsx",
    ),
    "utf8",
  );
  assert.match(
    appSrc,
    /<MerchantDashboardPage[\s\S]*?hasMoreProducts=\{Boolean\(nextCursors\.products\)\}[\s\S]*?loadingMoreProducts=\{loadingMoreKey === "products"\}[\s\S]*?onLoadMoreProducts=\{\(\) => void handleLoadMoreResource\("products"\)\}/,
    "App.tsx must wire hasMoreProducts, loadingMoreProducts, and onLoadMoreProducts to MerchantDashboardPage",
  );

  const merchantAccess = {
    kind: "authenticated",
    scope: "merchant",
    userId: "usr_m1",
    merchantId: "mer_1",
    merchantState: "ACTIVE",
    isMerchantOwner: true,
    merchantRoles: ["OWNER"],
    permissions: ["merchant.inventory.read", "merchant.inventory.adjust"],
  };
  const page1 = Array.from({ length: 100 }, (_, idx) => ({
    id: `prd_p1_${idx + 1}`,
    title: `常规充足商品 ${idx + 1}`,
    category: "HARDWARE",
    mode: "wholesale",
    price: 120,
    stock: 30,
    sold: 8,
    status: "PUBLISHED",
    merchantId: "mer_1",
    merchantName: "测试商家",
    cover: "常",
    accent: "blue",
    updatedAt: "2026-12-04",
    stockRestricted: false,
  }));
  const summaryWith1LowStock = {
    scope: "merchant",
    merchantId: "mer_1",
    window: "7d",
    generatedAt: "2026-12-04T08:00:00Z",
    windowStart: "2026-11-28",
    lowStockItems: 1,
  };

  let loadMoreCalls = 0;
  const onLoadMoreProducts = () => {
    loadMoreCalls += 1;
  };

  // 1. Before page 2 loads: header shows 库存预警 (1), body NEVER says 库存充足, exposes 立即加载更多商品
  const beforePage2Html = renderToStaticMarkup(
    React.createElement(MerchantDashboardPage, {
      products: page1,
      orders: [],
      quotes: [],
      afterSales: [],
      summary: summaryWith1LowStock,
      access: merchantAccess,
      hasMoreProducts: true,
      loadingMoreProducts: false,
      onLoadMoreProducts,
      onNavigate: () => undefined,
    }),
  );
  assert.ok(beforePage2Html.includes("库存预警 (1)"));
  assert.ok(!beforePage2Html.includes("库存充足"));
  assert.ok(!beforePage2Html.includes("当前没有低于预警线的商品"));
  assert.ok(beforePage2Html.includes("仍有 1 款预警商品位于未加载分页"));
  assert.ok(beforePage2Html.includes("当前仅扫描已加载的 100 款商品"));
  assert.ok(beforePage2Html.includes("立即加载更多商品"));

  // Interactive verification via React root mount & button click
  const { createRoot } = admin("react-dom/client");
  const { act } = React;
  class MiniNode extends EventTarget {
    constructor(nodeType, ownerDocument) {
      super();
      this.nodeType = nodeType;
      this.ownerDocument = ownerDocument;
      this.parentNode = null;
      this.childNodes = [];
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(child, ref) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      const idx = ref ? this.childNodes.indexOf(ref) : -1;
      if (idx >= 0) this.childNodes.splice(idx, 0, child);
      else this.childNodes.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
  }
  class MiniText extends MiniNode {
    constructor(text, doc) {
      super(3, doc);
      this.nodeValue = String(text ?? "");
    }
    get textContent() {
      return this.nodeValue;
    }
  }
  class MiniElement extends MiniNode {
    constructor(tag, doc) {
      super(1, doc);
      this.tagName = String(tag).toUpperCase();
      this.style = {};
      this.disabled = false;
      this.attributes = new Map();
    }
    setAttribute(k, v) {
      const key = String(k).toLowerCase();
      this.attributes.set(key, String(v));
      if (key === "disabled") this.disabled = true;
    }
    removeAttribute(k) {
      const key = String(k).toLowerCase();
      this.attributes.delete(key);
      if (key === "disabled") this.disabled = false;
    }
    get textContent() {
      return this.childNodes.map((n) => n.textContent ?? "").join("");
    }
    set textContent(v) {
      this.childNodes = v ? [new MiniText(v, this.ownerDocument)] : [];
    }
    findButtons(label) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.childNodes) {
          if (ch.nodeType === 1) {
            if (ch.tagName === "BUTTON" && ch.textContent.includes(label)) out.push(ch);
            walk(ch);
          }
        }
      };
      walk(this);
      return out;
    }
  }
  const host = new EventTarget();
  host.HTMLIFrameElement = class {};
  const doc = Object.assign(new EventTarget(), {
    nodeType: 9,
    defaultView: host,
    createElement: (tag) => new MiniElement(tag, doc),
    createElementNS: (_ns, tag) => new MiniElement(tag, doc),
    createTextNode: (txt) => new MiniText(txt, doc),
    createComment: (txt) => new MiniText(txt, doc),
  });
  const container = new MiniElement("div", doc);
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = host;
  globalThis.document = doc;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(container);
  t.after(() => {
    act(() => root.unmount());
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevAct === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT;
    else globalThis.IS_REACT_ACT_ENVIRONMENT = prevAct;
  });

  act(() => {
    root.render(
      React.createElement(MerchantDashboardPage, {
        products: page1,
        orders: [],
        quotes: [],
        afterSales: [],
        summary: summaryWith1LowStock,
        access: merchantAccess,
        hasMoreProducts: true,
        loadingMoreProducts: false,
        onLoadMoreProducts,
        onNavigate: () => undefined,
      }),
    );
  });

  const [loadMoreBtn] = container.findButtons("立即加载更多商品");
  assert.ok(loadMoreBtn, "expected 立即加载更多商品 button");
  const reactPropsKey = Object.keys(loadMoreBtn).find((k) => k.startsWith("__reactProps$"));
  act(() => {
    loadMoreBtn[reactPropsKey].onClick({ preventDefault() {}, stopPropagation() {} });
  });
  assert.equal(loadMoreCalls, 1, "clicking 立即加载更多商品 must invoke onLoadMoreProducts");

  // 2. While loading page 2: button disables and shows 正在加载…
  act(() => {
    root.render(
      React.createElement(MerchantDashboardPage, {
        products: page1,
        orders: [],
        quotes: [],
        afterSales: [],
        summary: summaryWith1LowStock,
        access: merchantAccess,
        hasMoreProducts: true,
        loadingMoreProducts: true,
        onLoadMoreProducts,
        onNavigate: () => undefined,
      }),
    );
  });
  const [loadingBtn] = container.findButtons("正在加载…");
  assert.ok(loadingBtn, "expected 正在加载… button while loadingMoreProducts=true");
  assert.equal(Boolean(loadingBtn[reactPropsKey]?.disabled || loadingBtn.disabled), true);

  // 3. Once page 2 loads the low-stock item (104 items total, hasMoreProducts=false): renders the item!
  const page2LowItem = {
    ...page1[0],
    id: "prd_p2_104",
    title: "第二页紧缺电机轴承",
    stock: 2,
    unit: "套",
  };
  act(() => {
    root.render(
      React.createElement(MerchantDashboardPage, {
        products: [...page1, page2LowItem],
        orders: [],
        quotes: [],
        afterSales: [],
        summary: summaryWith1LowStock,
        access: merchantAccess,
        hasMoreProducts: false,
        loadingMoreProducts: false,
        onLoadMoreProducts,
        onNavigate: () => undefined,
      }),
    );
  });
  assert.ok(container.textContent.includes("库存预警 (1)"));
  assert.ok(container.textContent.includes("第二页紧缺电机轴承"));
  assert.ok(!container.textContent.includes("未加载分页"));
  assert.ok(!container.textContent.includes("库存充足"));
});

import "./fe-wholesale-create-drawer.test.mjs";
import "./fe-suppliers-page.test.mjs";
import "./fe-inquiries-page.test.mjs";
import "./fe-merchant-live-reset-race.test.mjs";
