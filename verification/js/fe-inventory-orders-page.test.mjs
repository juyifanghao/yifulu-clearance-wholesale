import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { createServer, createServerModuleRunner } = await import(
  pathToFileURL(admin.resolve("vite"))
);
const React = admin("react");
const { renderToStaticMarkup } = admin("react-dom/server");

const repoRoot = path.resolve(
  fileURLToPath(new URL("../..", import.meta.url)),
);
const adminWebRoot = path.join(repoRoot, "clients/admin-web");
const srcRoot = path.join(adminWebRoot, "src");

const viteServer = await createServer({
  root: adminWebRoot,
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
  logLevel: "silent",
});
const runner = createServerModuleRunner(viteServer.environments.ssr);
after(async () => {
  await viteServer.close();
});

const inventoryModel = await runner.import(
  "/src/pages/management/inventory/inventoryPageModel.ts",
);
const ordersModel = await runner.import(
  "/src/pages/management/orders/ordersPageModel.ts",
);
const inventoryPageMod = await runner.import(
  "/src/pages/management/InventoryPage.tsx",
);
const ordersPageMod = await runner.import(
  "/src/pages/management/OrdersPage.tsx",
);

const { InventoryPage } = inventoryPageMod;
const { OrdersPage, exportOrderRows: reExportedOrderRows } = ordersPageMod;

function makeProduct(overrides = {}) {
  return {
    id: "prd_001",
    stockId: "stk_001",
    listingId: "lst_001",
    skuCode: "SKU-1001",
    title: "加厚不锈钢收纳架",
    mode: "wholesale",
    category: "HARDWARE",
    merchantName: "星光日百旗舰仓",
    merchantId: "mer_001",
    price: 88.5,
    stock: 20,
    sold: 120,
    updatedAt: "2026-12-05 10:00",
    cover: "架",
    accent: "blue",
    status: "PUBLISHED",
    minOrderQty: 10,
    unit: "箱",
    purchaseStep: 5,
    stockSource: "SELF",
    stockRestricted: false,
    refundRestockQuota: 0,
    ...overrides,
  };
}

function makeOrder(overrides = {}) {
  return {
    id: "ord_20261205_001",
    merchant: "星光日百旗舰仓",
    merchantId: "mer_001",
    buyer: "华东百货采购部",
    mode: "wholesale",
    item: "加厚不锈钢收纳架",
    amount: 885,
    delivery: "快递",
    statusCode: "TO_SHIP",
    status: "待发货",
    state: "ACTIVE",
    paymentState: "PAID",
    createdAt: "2026-12-05 10:30",
    deliveryInfo: {
      receiver: "张经理",
      phone: "13800001111",
      address: "上海市浦东新区张江路 88 号",
    },
    lines: [
      {
        id: "line_1",
        listingId: "lst_001",
        stockId: "stk_001",
        title: "加厚不锈钢收纳架",
        quantity: 10,
        shipped: 0,
        received: 0,
        amount: 885,
      },
    ],
    ...overrides,
  };
}

test("库存纯函数模型：板块/关键词/水位筛选与受限库存隔离语义", () => {
  assert.equal(inventoryModel.resolveInventoryWarningLine(true), 5);
  assert.equal(inventoryModel.resolveInventoryWarningLine(false), 50);

  const products = [
    makeProduct({ id: "p1", title: "加厚五金货架", skuCode: "HW-01", mode: "wholesale", category: "HARDWARE", stock: 3 }),
    makeProduct({ id: "p2", title: "清仓电热壶", skuCode: "AP-02", mode: "clearance", category: "APPLIANCE", stock: 12, saleMode: "TAKE_ALL" }),
    makeProduct({ id: "p3", title: "受限库存商品", skuCode: "RS-03", mode: "wholesale", category: "TEXTILE", stock: 2, stockRestricted: true }),
    makeProduct({ id: "p4", title: "充足纸箱批货", skuCode: "PK-04", mode: "wholesale", category: "PACKAGING", stock: 80 }),
  ];

  // 板块筛选
  assert.deepEqual(
    inventoryModel
      .filterInventoryProducts(products, { modeTab: "clearance", query: "", stockFilter: "全部库存", warningLine: 5 })
      .map((item) => item.id),
    ["p2"],
  );

  // 关键词同时命中货号、标题、类目中文名
  assert.deepEqual(
    inventoryModel
      .filterInventoryProducts(products, { modeTab: "all", query: "  ap-02 ", stockFilter: "全部库存", warningLine: 5 })
      .map((item) => item.id),
    ["p2"],
  );
  assert.deepEqual(
    inventoryModel
      .filterInventoryProducts(products, { modeTab: "all", query: "五金", stockFilter: "全部库存", warningLine: 5 })
      .map((item) => item.id),
    ["p1"],
  );

  // 低库存预警与库存充足均严格排除 stockRestricted 商品
  assert.deepEqual(
    inventoryModel
      .filterInventoryProducts(products, { modeTab: "all", query: "", stockFilter: "库存预警", warningLine: 5 })
      .map((item) => item.id),
    ["p1"],
  );
  assert.deepEqual(
    inventoryModel
      .filterInventoryProducts(products, { modeTab: "all", query: "", stockFilter: "库存充足", warningLine: 5 })
      .map((item) => item.id),
    ["p2", "p4"],
  );

  // 页签与 KPI 汇总联动
  const kpi = inventoryModel.buildInventoryKpiSummary({
    products,
    modeTab: "all",
    warningLine: 5,
    hasMoreProducts: true,
  });
  assert.deepEqual(inventoryModel.buildInventoryTabItems(kpi), [
    { key: "all", label: "全部商品", count: "4+" },
    { key: "wholesale", label: "批发商品", count: "3" },
    { key: "clearance", label: "清仓批次", count: "1" },
  ]);
});

test("库存纯函数模型：权限优先级、调库校验与销售规则格式化", () => {
  const selfWholesale = makeProduct({ mode: "wholesale", stock: 20, stockSource: "SELF" });
  const dropshipNoQuota = makeProduct({ mode: "wholesale", stock: 10, stockSource: "DROPSHIP", refundRestockQuota: 0 });
  const dropshipWithQuota = makeProduct({ mode: "wholesale", stock: 10, stockSource: "DROPSHIP", refundRestockQuota: 3 });
  const clearancePieceWithQuota = makeProduct({ mode: "clearance", saleMode: "PIECE", stock: 10, refundRestockQuota: 3 });
  const takeAllNoQuota = makeProduct({ mode: "clearance", saleMode: "TAKE_ALL", stock: 1, refundRestockQuota: 0 });
  const takeAllWithQuota = makeProduct({ mode: "clearance", saleMode: "TAKE_ALL", stock: 0, refundRestockQuota: 1 });
  const restricted = makeProduct({ stockRestricted: true });

  // 权限与业务禁调优先级（#330：代发批发允许自主调库，仅整批买断清仓无返仓额度时禁调）
  assert.equal(inventoryModel.getInventoryAdjustDisableReason(restricted, true), "当前账号无库存读取与盘点权限");
  assert.equal(inventoryModel.getInventoryAdjustDisableReason(selfWholesale, false), "当前账号无库存盘点调整权限");
  assert.equal(inventoryModel.getInventoryAdjustDisableReason(dropshipNoQuota, true), undefined);
  assert.equal(inventoryModel.getInventoryAdjustDisableReason(dropshipWithQuota, true), undefined);
  assert.equal(
    inventoryModel.getInventoryAdjustDisableReason(takeAllNoQuota, true),
    "整批买断清仓批次固定为 1 批，不支持增减件数",
  );
  assert.equal(inventoryModel.getInventoryAdjustDisableReason(takeAllWithQuota, true), undefined);

  // 销售规则与仓源展示
  assert.deepEqual(inventoryModel.formatInventorySaleRule(selfWholesale), {
    ruleText: "10箱起批 · 步进 5",
    warehouseText: "商家自营仓",
    priceNote: "阶梯起步价",
  });
  assert.deepEqual(inventoryModel.formatInventorySaleRule(dropshipNoQuota), {
    ruleText: "10箱起批 · 步进 5",
    warehouseText: "合作供应商代发",
    priceNote: "阶梯起步价",
  });
  assert.deepEqual(inventoryModel.formatInventorySaleRule(takeAllNoQuota), {
    ruleText: "整批买断",
    warehouseText: "商家自营仓",
    priceNote: "清仓价",
  });

  // 预览与校验规则（#330：代发批发可自由补货/核减，清仓按退款返仓额度补货）
  assert.deepEqual(inventoryModel.computeInventoryAdjustPreview(10, "add", "5.9"), {
    parsedQty: 5,
    signedDelta: 5,
    previewStock: 15,
  });
  assert.deepEqual(inventoryModel.computeInventoryAdjustPreview(3, "sub", "8"), {
    parsedQty: 8,
    signedDelta: -8,
    previewStock: 0,
  });
  assert.deepEqual(
    inventoryModel.validateInventoryAdjustInput(selfWholesale, "add", "0", "日常入库补货"),
    { valid: false, error: "请输入大于 0 的整数调整数量" },
  );
  assert.deepEqual(
    inventoryModel.validateInventoryAdjustInput(selfWholesale, "sub", "21", "线下出库核减"),
    { valid: false, error: "核减数量不能超过当前可售库存（20）" },
  );
  assert.deepEqual(
    inventoryModel.validateInventoryAdjustInput(dropshipNoQuota, "add", "5", "日常入库补货"),
    { valid: true, parsedQty: 5, signedDelta: 5, reason: "日常入库补货" },
  );
  assert.deepEqual(
    inventoryModel.validateInventoryAdjustInput(clearancePieceWithQuota, "add", "4", "退货验收入库"),
    { valid: false, error: "回补数量超过本商品的退款返仓额度" },
  );
  assert.deepEqual(
    inventoryModel.validateInventoryAdjustInput(clearancePieceWithQuota, "add", "3", "退货验收入库"),
    { valid: true, parsedQty: 3, signedDelta: 3, reason: "退货验收入库" },
  );
  assert.deepEqual(
    inventoryModel.validateInventoryAdjustInput(selfWholesale, "add", "5", "   "),
    { valid: false, error: "请填写库存盘点或调整原因" },
  );

  // 方向切换、起批量预警线、脏状态与通知文案
  assert.equal(inventoryModel.isInventoryAdjustSubDisabled(dropshipWithQuota), false);
  assert.equal(inventoryModel.isInventoryAdjustSubDisabled(takeAllWithQuota), true);
  assert.equal(inventoryModel.isInventoryAdjustSubDisabled(selfWholesale), false);
  assert.equal(inventoryModel.resolveProductWarningLine(selfWholesale, 5), 10);
  assert.equal(inventoryModel.resolveProductWarningLine(takeAllNoQuota, 5), null);
  assert.equal(inventoryModel.defaultAdjustQtyForProduct(takeAllNoQuota), "1");
  assert.equal(inventoryModel.defaultAdjustQtyForProduct(selfWholesale), "10");
  assert.equal(inventoryModel.isInventoryAdjustDirty(selfWholesale, "10", "日常入库补货"), false);
  assert.equal(inventoryModel.isInventoryAdjustDirty(selfWholesale, "12", "日常入库补货"), true);
  assert.equal(inventoryModel.resolveInventoryAdjustDirectionReason("sub", "日常入库补货"), "线下出库核减");
  assert.equal(inventoryModel.resolveInventoryAdjustDirectionReason("add", "线下出库核减"), "日常入库补货");
  assert.equal(
    inventoryModel.formatInventoryAdjustSuccessMessage({ title: "不锈钢货架", stock: 25 }, "add", 5),
    "「不锈钢货架」库存已增加 5，当前可售 25",
  );
});

test("订单纯函数模型：页签/板块/搜索筛选、KPI 汇总与异常单口径一致", () => {
  const orders = [
    makeOrder({ id: "ord_1", mode: "wholesale", statusCode: "TO_SHIP", status: "待发货", paymentState: "PAID", amount: 500 }),
    makeOrder({ id: "ord_2", mode: "clearance", buyer: "华南连锁", item: "尾货灯具", statusCode: "PENDING_PAYMENT", status: "待付款", paymentState: "UNPAID", amount: 300 }),
    makeOrder({ id: "ord_3", mode: "clearance", statusCode: "PAYMENT_EXCEPTION", status: "付款异常", state: "PAYMENT_EXCEPTION", paymentState: "CAPTURED_EXCEPTION", amount: 900 }),
    makeOrder({ id: "ord_4", mode: "wholesale", statusCode: "CLOSED", status: "已关闭", state: "CANCELLED", paymentState: "UNPAID", amount: 120 }),
    makeOrder({ id: "ord_5", mode: "wholesale", statusCode: "COMPLETED", status: "已完成", state: "COMPLETED", paymentState: undefined, amount: 700 }),
  ];

  const summary = ordersModel.buildOrdersSummary(orders);
  assert.equal(summary.totalCount, 5);
  assert.equal(summary.pendingShipments, 1);
  assert.equal(summary.closedOrException, 2);
  // 仅计入 ord_1 (PAID) 与 ord_5 (fallback paid active)，排除 UNPAID / CAPTURED_EXCEPTION / CLOSED
  assert.equal(summary.paidAmount, 1200);
  assert.equal(summary.tabCounts.ALL, 5);
  assert.equal(summary.tabCounts.TO_SHIP, 1);
  assert.equal(summary.tabCounts.PENDING_PAYMENT, 1);
  assert.equal(summary.tabCounts.EXCEPTION, 1);
  assert.equal(summary.tabCounts.CLOSED, 1);
  assert.equal(summary.tabCounts.COMPLETED, 1);

  assert.deepEqual(
    ordersModel.filterOrders(orders, { tab: "EXCEPTION", scene: "全部板块", query: "" }).map((item) => item.id),
    ["ord_3"],
  );
  assert.deepEqual(
    ordersModel.filterOrders(orders, { tab: "ALL", scene: "企业清仓", query: "华南" }).map((item) => item.id),
    ["ord_2"],
  );
  assert.deepEqual(
    ordersModel.filterOrders(orders, { tab: "ALL", scene: "批发市场", query: "ORD_5" }).map((item) => item.id),
    ["ord_5"],
  );
});

test("订单纯函数模型：CSV 导出防公式注入转义与 OrdersPage 重导出一致性", () => {
  assert.equal(reExportedOrderRows, ordersModel.exportOrderRows);

  const dangerousOrders = [
    makeOrder({
      id: "ord_csv_1",
      merchant: "=CMD|' /C calc'!A0",
      buyer: " +SUM(A1:A2)",
      item: "清仓货架,带\"引号\"\n换行",
      mode: "clearance",
      amount: 199.5,
      delivery: "自提",
      status: "待发货",
      createdAt: "2026-12-05 11:00",
    }),
    makeOrder({
      id: "ord_csv_2",
      merchant: "@HYPERLINK(\"http://evil\")",
      buyer: "-2+3",
      item: "普通百货",
      mode: "wholesale",
      amount: 88,
      delivery: "快递",
      status: "已完成",
      createdAt: "2026-12-05 12:00",
    }),
  ];

  const csv = ordersModel.buildOrderExportCsv(dangerousOrders);
  const lines = csv.split("\r\n");
  assert.equal(lines[0], "订单号,所属商家,买家,板块,商品,金额,交付方式,状态,下单时间");
  assert.ok(lines[1].includes("'=CMD|' /C calc'!A0"), "等号开头单元格必须加单引号防公式注入");
  assert.ok(lines[1].includes("' +SUM(A1:A2)"), "前导空白后的加号公式必须加单引号中和");
  assert.ok(csv.includes("\"清仓货架,带\"\"引号\"\"\n换行\""), "逗号、双引号与换行必须按 RFC4180 转义");
  assert.ok(csv.includes("\"'@HYPERLINK(\"\"http://evil\"\")\""), "@ 开头公式必须加单引号中和");
  assert.ok(csv.includes("'-2+3"), "减号开头文本公式必须加单引号中和");
});

test("订单纯函数模型：缩略图匹配、待懒加载队列与详情状态标签", () => {
  const products = [
    makeProduct({ id: "stk_001", listingId: "lst_001", category: "TEXTILE", accent: "orange", imageUrl: "https://cdn.example/p1.png" }),
    makeProduct({ id: "stk_002", listingId: "lst_002", category: "HARDWARE", accent: "blue", imageUrl: undefined }),
  ];

  const ordWithMatchedProduct = makeOrder({ id: "o1", evidenceId: "ev_1" });
  const ordNeedLazy = makeOrder({
    id: "o2",
    evidenceId: "ev_2",
    lines: [{ id: "l2", listingId: "lst_002", stockId: "stk_002", title: "无图商品", quantity: 1, shipped: 0, received: 0, amount: 50, evidenceId: "ev_line_2" }],
  });

  const thumbMatched = ordersModel.buildOrderThumbProduct({
    order: ordWithMatchedProduct,
    products,
    lazyMediaUrls: {},
    getCachedOrderMediaUrl: () => undefined,
  });
  assert.equal(thumbMatched.imageUrl, "https://cdn.example/p1.png");
  assert.equal(thumbMatched.category, "TEXTILE");

  const thumbCached = ordersModel.buildOrderThumbProduct({
    order: ordNeedLazy,
    products,
    lazyMediaUrls: {},
    getCachedOrderMediaUrl: (orderId, evId) => (orderId === "o2" && evId === "ev_line_2" ? "blob:cached-2" : undefined),
  });
  assert.equal(thumbCached.imageUrl, "blob:cached-2");

  const tasks = ordersModel.collectPendingOrderMediaTasks({
    visible: [ordWithMatchedProduct, ordNeedLazy],
    detailOrder: ordNeedLazy,
    products,
    lazyMediaUrls: {},
    getCachedOrderMediaUrl: () => undefined,
  });
  assert.deepEqual(tasks, [
    { orderId: "o2", evidenceId: "ev_2" },
    { orderId: "o2", evidenceId: "ev_line_2" },
  ]);

  assert.equal(
    ordersModel.resolveOrderPaymentStateLabel(
      makeOrder({ state: "PAYMENT_EXCEPTION", paymentState: undefined, statusCode: "PAYMENT_EXCEPTION", status: "付款异常" }),
    ),
    "异常待退回",
  );
  assert.equal(
    ordersModel.resolveOrderRawStateLabel(makeOrder({ state: "UNKNOWN_RAW", status: "自定义状态" })),
    "自定义状态",
  );
});

test("页面 SSR 回归：InventoryPage 权限控制与 OrdersPage 双端标题/导出按钮禁用态", () => {
  const sampleProducts = [makeProduct()];
  const htmlDenied = renderToStaticMarkup(
    React.createElement(InventoryPage, {
      products: sampleProducts,
      access: {
        kind: "authenticated",
        scope: "merchant",
        userId: "usr_staff",
        merchantId: "mer_001",
        isMerchantOwner: false,
        merchantRoles: ["MERCHANT_STAFF"],
        permissions: ["merchant.inventory.read"],
      },
    }),
  );
  assert.ok(htmlDenied.includes("库存与预警管理"));
  assert.ok(htmlDenied.includes("当前账号无库存盘点调整权限"));
  assert.ok(htmlDenied.includes("disabled=\"\"") || htmlDenied.includes("disabled"));

  const htmlAllowed = renderToStaticMarkup(
    React.createElement(InventoryPage, {
      products: sampleProducts,
      access: {
        kind: "authenticated",
        scope: "merchant",
        userId: "usr_owner",
        merchantId: "mer_001",
        isMerchantOwner: true,
        merchantRoles: ["MERCHANT_OWNER"],
        permissions: ["merchant.inventory.read", "merchant.inventory.adjust"],
      },
    }),
  );
  assert.ok(!htmlAllowed.includes("当前账号无库存盘点调整权限"));

  const platformHtml = renderToStaticMarkup(
    React.createElement(OrdersPage, {
      orders: [makeOrder()],
      isPlatform: true,
    }),
  );
  assert.ok(platformHtml.includes("订单监管"));
  assert.ok(platformHtml.includes("导出 CSV"));
  assert.ok(platformHtml.includes("ord_20261205_001"));

  const merchantEmptyHtml = renderToStaticMarkup(
    React.createElement(OrdersPage, {
      orders: [],
      isPlatform: false,
    }),
  );
  assert.ok(merchantEmptyHtml.includes("交易订单"));
  assert.ok(merchantEmptyHtml.includes("当前没有可导出的订单"));
  assert.ok(merchantEmptyHtml.includes("没有匹配订单"));
});

test("代码卫生守卫：库存与订单重构产物 0 硬编码色值、0 内联 style=", () => {
  const targetFiles = [
    "pages/management/InventoryPage.tsx",
    "pages/management/OrdersPage.tsx",
    "pages/management/inventory/inventoryPageModel.ts",
    "pages/management/inventory/useInventoryPageActions.ts",
    "pages/management/inventory/InventoryTableSection.tsx",
    "pages/management/inventory/InventoryAdjustModal.tsx",
    "pages/management/orders/ordersPageModel.ts",
    "pages/management/orders/useOrdersDetailActions.ts",
    "pages/management/orders/OrdersToolbarSection.tsx",
    "pages/management/orders/OrdersTableSection.tsx",
    "pages/management/orders/OrderDetailDrawer.tsx",
  ];
  const colorRe = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\brgba?\s*\(|\bhsla?\s*\(/;
  const inlineStyleRe = /\bstyle\s*=\s*\{/;

  for (const rel of targetFiles) {
    const abs = path.join(srcRoot, rel);
    const content = fs.readFileSync(abs, "utf8");
    const lineCount = content.replace(/\r\n/g, "\n").split("\n").length - (content.endsWith("\n") ? 1 : 0);
    assert.ok(lineCount <= 350, `${rel} 超出 350 行上限（当前 ${lineCount} 行）`);
    assert.equal(colorRe.test(content), false, `${rel} 不允许包含硬编码色值`);
    assert.equal(inlineStyleRe.test(content), false, `${rel} 不允许包含内联 style=`);
  }
});
