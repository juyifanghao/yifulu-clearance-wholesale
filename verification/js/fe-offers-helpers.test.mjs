import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const admin = createRequire(new URL("../../clients/admin-web/package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const source = new URL("../../clients/admin-web/src/pages/merchant/offers/offerHelpers.ts", import.meta.url);
const { module: helpers } = await runnerImport(fileURLToPath(source), { configFile: false });
const catalogModelSource = new URL("../../clients/admin-web/src/pages/merchant/offers/offersCatalogModel.ts", import.meta.url);
const { module: catalogModel } = await runnerImport(fileURLToPath(catalogModelSource), { configFile: false });

test("specs preserve order, free text and colons within values", () => {
  for (const empty of [undefined, "", " · "]) {
    assert.deepEqual(helpers.parseSpecsText(empty), [{ key: "", value: "" }]);
  }
  assert.deepEqual(helpers.parseSpecsText(" 颜色 ： 红：白 · · 加大 "), [
    { key: "颜色", value: "红：白" }, { key: "规格", value: "加大" },
  ]);
});

test("discount tags show valid tier savings to one decimal place", () => {
  for (const [base, tier] of [[NaN, 1], [0, 1], [100, Infinity], [100, 0], [100, 101], [1000, 995]]) {
    assert.equal(helpers.formatDiscountTag(base, tier), "");
  }
  assert.equal(helpers.formatDiscountTag(100, 80), "8折");
  assert.equal(helpers.formatDiscountTag(100, 85), "8.5折");
});

test("mixed policy summary uses cents, quantity units and the SKU minimum flag", () => {
  assert.equal(helpers.formatMixedPolicySummary({
    thresholdType: "AMOUNT", minimum: 12345, waiveSkuMinimum: true,
  }), "满 ¥123.45 · 免单款起批量");
  for (const [quantityUnit, expected] of [["箱", "箱"], ["", "件"]]) {
    assert.equal(helpers.formatMixedPolicySummary({
      thresholdType: "QUANTITY", minimum: 12, quantityUnit, waiveSkuMinimum: false,
    }), `满 12 ${expected} · 保留单款起批量`);
  }
});

test("product tone respects listing status precedence over abnormal quotes", () => {
  for (const [status, quoteStatus, tone] of [
    ["PUBLISHED", "ABNORMAL", "green"], ["PENDING_REVIEW", "ABNORMAL", "orange"],
    ["SUSPENDED", undefined, "red"], ["REJECTED", undefined, "red"],
    ["DRAFT", "ABNORMAL", "red"], ["DRAFT", undefined, "gray"],
  ]) {
    assert.equal(helpers.productTone({ status, quoteStatus }), tone);
  }
});

test("batch rows have independent keys, sequenced codes and editable defaults", () => {
  const row = helpers.makeBatchRow("SKU", 0, ["size", "color"]);
  assert.ok(row.idempotencyKey);
  assert.match(row.rowId, /^row_/);
  assert.deepEqual(row, {
    rowId: row.rowId, idempotencyKey: row.idempotencyKey, specValues: { size: "", color: "" },
    skuCode: "SKU-01", overrideBasePriceYuan: "", stock: "200", supplierSkuCode: "",
    overrideSupplierCostYuan: "", status: "IDLE", errorMsg: "",
  });
  const next = helpers.makeBatchRow("SKU", 10, ["size", "color"], {
    specValues: { size: "L", old: "discard" }, overrideBasePriceYuan: "2.50", stock: "0",
    supplierSkuCode: "S", overrideSupplierCostYuan: "12.80",
  });
  assert.notEqual(next.idempotencyKey, row.idempotencyKey);
  assert.notEqual(next.rowId, row.rowId);
  assert.deepEqual(next, {
    ...row, rowId: next.rowId, idempotencyKey: next.idempotencyKey, skuCode: "SKU-11",
    specValues: { size: "L", color: "" }, overrideBasePriceYuan: "2.50", stock: "0",
    supplierSkuCode: "S", overrideSupplierCostYuan: "12.80",
  });
});

function useStorage(t, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  });
}

test("draft storage isolates merchants, clears one draft and tolerates invalid data", (t) => {
  const items = new Map();
  useStorage(t, {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: key => items.delete(key),
  });
  const draft = { title: "样品", publishMode: "BATCH" };
  const key = helpers.makeDraftStorageKey("a");
  assert.equal(key, "yifulu.draft.wholesale.a");
  helpers.writeSavedWholesaleDraft("", draft);
  assert.equal(items.size, 0);
  helpers.writeSavedWholesaleDraft("a", draft);
  helpers.writeSavedWholesaleDraft("b", { title: "其他" });
  assert.equal(items.get(key), JSON.stringify(draft));
  assert.deepEqual(helpers.readSavedWholesaleDraft("a"), draft);
  helpers.clearSavedWholesaleDraft("a");
  assert.equal(helpers.readSavedWholesaleDraft("a"), null);
  assert.deepEqual(helpers.readSavedWholesaleDraft("b"), { title: "其他" });
  for (const invalid of ["{", "null", "42"]) {
    items.set(key, invalid);
    assert.equal(helpers.readSavedWholesaleDraft("a"), null);
  }
});

for (const failure of ["missing", "throwing"]) {
  test(`draft operations tolerate ${failure} storage`, (t) => {
    const fail = () => { throw new Error("Storage unavailable"); };
    useStorage(t, failure === "missing" ? undefined : { getItem: fail, setItem: fail, removeItem: fail });
    assert.equal(helpers.readSavedWholesaleDraft("a"), null);
    helpers.writeSavedWholesaleDraft("a", { title: "样品" });
    helpers.clearSavedWholesaleDraft("a");
  });
}

test("Issue #155: wholesale status KPI/tab counts form a strict mutually exclusive partition (published + suspended + pending + abnormal === all)", () => {
  // Exact T13-UI-02 reproduction: 11 items (7 published, 3 pending, 1 rejected)
  const initial = [
    ...Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, status: "PUBLISHED", quoteStatus: "NORMAL" })),
    ...Array.from({ length: 3 }, (_, i) => ({ id: `w${i}`, status: "PENDING_REVIEW", quoteStatus: "PENDING" })),
    { id: "r0", status: "REJECTED", quoteStatus: "ABNORMAL" },
  ];
  const c0 = helpers.computeOfferStatusCounts(initial);
  assert.deepEqual(c0, { all: 11, published: 7, suspended: 0, pending: 3, abnormal: 1 });
  assert.equal(c0.published + c0.suspended + c0.pending + c0.abnormal, c0.all);

  // Suspend 2 published items (even if a legacy/stale payload still carried quoteStatus: "ABNORMAL")
  const afterSuspend = initial.map((item, idx) =>
    idx < 2 ? { ...item, status: "SUSPENDED", quoteStatus: "ABNORMAL" } : item,
  );
  const c1 = helpers.computeOfferStatusCounts(afterSuspend);
  assert.deepEqual(c1, { all: 11, published: 5, suspended: 2, pending: 3, abnormal: 1 });
  assert.equal(c1.published + c1.suspended + c1.pending + c1.abnormal, c1.all);

  // Tab filtering must be pairwise disjoint and match bucket counts exactly
  for (const [tab, expected] of [
    ["all", 11],
    ["published", 5],
    ["suspended", 2],
    ["pending", 3],
    ["abnormal", 1],
  ]) {
    const matched = afterSuspend.filter((item) => helpers.matchesOfferStatusTab(item, tab));
    assert.equal(matched.length, expected, `tab=${tab}`);
  }
  const suspendedItems = afterSuspend.filter((item) => helpers.matchesOfferStatusTab(item, "suspended"));
  const abnormalItems = afterSuspend.filter((item) => helpers.matchesOfferStatusTab(item, "abnormal"));
  assert.equal(
    suspendedItems.some((item) => abnormalItems.includes(item)),
    false,
    "SUSPENDED items must never overlap with abnormal/needs-edit tab",
  );

  // Resubmit the 2 suspended items -> pending increases by 2, suspended returns to 0, abnormal stays 1
  const afterResubmit = afterSuspend.map((item) =>
    item.status === "SUSPENDED" ? { ...item, status: "PENDING_REVIEW", quoteStatus: "PENDING" } : item,
  );
  const c2 = helpers.computeOfferStatusCounts(afterResubmit);
  assert.deepEqual(c2, { all: 11, published: 5, suspended: 0, pending: 5, abnormal: 1 });
  assert.equal(c2.published + c2.suspended + c2.pending + c2.abnormal, c2.all);

  // Quote status derivation never labels SUSPENDED as ABNORMAL
  assert.equal(helpers.deriveOfferQuoteStatus("PUBLISHED"), "NORMAL");
  assert.equal(helpers.deriveOfferQuoteStatus("SUSPENDED"), "NORMAL");
  assert.equal(helpers.deriveOfferQuoteStatus("PENDING_REVIEW"), "PENDING");
  assert.equal(helpers.deriveOfferQuoteStatus("REJECTED"), "ABNORMAL");
});

test("Issue #155: resolveOfferDisplayReason hides generic self-suspend notes while keeping platform suspension and rejection reasons", () => {
  assert.equal(
    helpers.resolveOfferDisplayReason({ status: "SUSPENDED", reason: "工作台下架" }),
    "",
  );
  assert.equal(
    helpers.resolveOfferDisplayReason({ status: "SUSPENDED", reason: "商家自主下架" }),
    "",
  );
  assert.equal(
    helpers.resolveOfferDisplayReason({ status: "SUSPENDED", reason: "资质附件待补充" }),
    "资质附件待补充",
  );
  assert.equal(
    helpers.resolveOfferDisplayReason({ status: "REJECTED", reason: "阶梯报价填写有误" }),
    "阶梯报价填写有误",
  );
  assert.equal(
    helpers.resolveOfferDisplayReason({ status: "PUBLISHED", reason: "L过审" }),
    "L过审",
  );

  // Source wiring guard: merchantApi.ts, api.ts, and OffersPage.tsx must not map SUSPENDED -> ABNORMAL
  for (const rel of [
    "../../clients/admin-web/src/pages/merchant/merchantApi.ts",
    "../../clients/admin-web/src/pages/merchant/api/merchantWholesaleApi.ts",
    "../../clients/admin-web/src/services/api.ts",
    "../../clients/admin-web/src/services/apiMappers.ts",
    "../../clients/admin-web/src/services/apiProductMapper.ts",
    "../../clients/admin-web/src/services/platformCommands.ts",
    "../../clients/admin-web/src/pages/merchant/OffersPage.tsx",
    "../../clients/admin-web/src/pages/merchant/offers/offersCatalogModel.ts",
    "../../clients/admin-web/src/pages/merchant/offers/useOffersActions.ts",
  ]) {
    const src = fs.readFileSync(new URL(rel, import.meta.url), "utf8");
    assert.doesNotMatch(
      src,
      /===\s*"SUSPENDED"\s*\|\|\s*[^?\n]*===\s*"REJECTED"\s*\?\s*"ABNORMAL"/,
      `${rel} must not collapse SUSPENDED into ABNORMAL quoteStatus`,
    );
  }
});

test("offersCatalogModel: mergeWholesaleCatalogItems 区分离线与在线模式并仅回填缺失主图", () => {
  const props = [
    { id: "w1", mode: "wholesale", title: "A", imageUrl: "https://img/a.png" },
    { id: "w2", mode: "wholesale", title: "B", imageUrl: "https://img/b.png" },
    { id: "c1", mode: "clearance", title: "C", imageUrl: "https://img/c.png" },
  ];
  const live = [
    { id: "w1", mode: "wholesale", title: "A-live", imageUrl: "" },
    { id: "w2", mode: "wholesale", title: "B-live", imageUrl: "https://img/live-b.png" },
  ];
  assert.deepEqual(
    catalogModel.mergeWholesaleCatalogItems(props, live, { isLive: false, catalogLoaded: false }).map((p) => p.id),
    ["w1", "w2"],
  );
  assert.deepEqual(
    catalogModel.mergeWholesaleCatalogItems(props, live, { isLive: true, catalogLoaded: false }),
    [],
  );
  const merged = catalogModel.mergeWholesaleCatalogItems(props, live, { isLive: true, catalogLoaded: true });
  assert.equal(merged[0].imageUrl, "https://img/a.png");
  assert.equal(merged[1].imageUrl, "https://img/live-b.png");
});

test("offersCatalogModel: filterWholesaleOffers 与 paginateOffers 正确组合多维筛选与分页边界", () => {
  const items = [
    {
      id: "o1", offerId: "off-1", mode: "wholesale", status: "PUBLISHED",
      title: "304不锈钢螺丝", skuCode: "SS-01", specs: "规格：M6", category: "HARDWARE", stockSource: "OWN",
    },
    {
      id: "o2", offerId: "off-2", mode: "wholesale", status: "PUBLISHED",
      title: "纯棉工装T恤", skuCode: "AP-02", specs: "颜色：藏青", category: "APPAREL", stockSource: "OWN",
    },
    {
      id: "o3", offerId: "off-3", mode: "wholesale", status: "SUSPENDED",
      title: "纸箱打包带", skuCode: "PK-03", specs: "", category: "PACKAGING", stockSource: "DROPSHIP",
    },
  ];
  const offerDetails = new Map([
    ["off-2", { id: "off-2", fulfillmentMode: "SUPPLIER_DROPSHIP", supplierId: "sup-9" }],
  ]);
  const lookups = {
    offerDetails,
    categoryLabelMap: new Map([["HARDWARE", "五金工具"], ["APPAREL", "服装鞋帽"]]),
    supplierNameMap: new Map([["sup-9", "广州源头制衣厂"]]),
  };

  // 按代发厂家名称关键词 + 厂家代发筛选
  const dropshipMatched = catalogModel.filterWholesaleOffers(
    items,
    { tab: "published", categoryFilter: catalogModel.ALL_CATEGORIES_FILTER, stockFilter: catalogModel.STOCK_FILTER_DROPSHIP, query: "源头制衣" },
    lookups,
  );
  assert.deepEqual(dropshipMatched.map((x) => x.id), ["o2"]);

  // 按类目中文名称筛选 + 自有库存筛选
  const ownMatched = catalogModel.filterWholesaleOffers(
    items,
    { tab: "all", categoryFilter: "HARDWARE", stockFilter: catalogModel.STOCK_FILTER_OWN, query: "五金" },
    lookups,
  );
  assert.deepEqual(ownMatched.map((x) => x.id), ["o1"]);

  // 分页边界：页码超出最大页时自动钳位，空数组仍返回第 1 页
  const paged = catalogModel.paginateOffers(items, 99, 2);
  assert.equal(paged.pages, 2);
  assert.equal(paged.currentPage, 2);
  assert.deepEqual(paged.visibleIds, ["o3"]);
  const emptyPage = catalogModel.paginateOffers([], 3, 8);
  assert.equal(emptyPage.pages, 1);
  assert.equal(emptyPage.currentPage, 1);
  assert.deepEqual(emptyPage.pageRows, []);
});

test("offersCatalogModel: buildWholesaleCloneSeed 正确保留阶梯价、规格维度、图片与金额转换", () => {
  const product = {
    id: "p-1",
    offerId: "off-1",
    title: "工业加厚收纳箱",
    category: "PACKAGING",
    price: 38.5,
    tiers: [{ threshold: 10, unitPrice: 38.5 }, { threshold: 50, unitPrice: 34 }],
    unit: "箱",
    minOrderQty: 10,
    purchaseStep: 5,
    specs: "颜色：灰 · 容积：60L",
    imageUrl: "https://img/cover.png",
    evidenceId: "ev-fallback",
  };
  const detail = {
    id: "off-1",
    spuId: "spu-99",
    unit: "件",
    minOrderQty: 2,
    purchaseStep: 1,
    specs: { 颜色: "灰", 型号: "XL" },
    mixedGroupId: "mix-7",
    deliveryMethods: ["SHIP"],
    deliveryFeeCents: 1500,
    description: "加厚抗压",
    images: ["img-1", "img-2"],
    fulfillmentMode: "SUPPLIER_DROPSHIP",
    supplierId: "sup-1",
    supplierSkuCode: "SUP-XL",
    supplierCostCents: 2280,
  };
  const seedWithDetail = catalogModel.buildWholesaleCloneSeed(product, detail);
  assert.equal(seedWithDetail.spuId, "spu-99");
  assert.deepEqual(seedWithDetail.tiers, [
    { threshold: 10, unitPrice: 38.5 },
    { threshold: 50, unitPrice: 34 },
  ]);
  assert.deepEqual(seedWithDetail.specKeys, ["颜色", "型号"]);
  assert.equal(seedWithDetail.deliveryFeeYuan, "15");
  assert.equal(seedWithDetail.supplierCostYuan, "22.80");
  assert.equal(seedWithDetail.mixedGroupId, "mix-7");
  assert.deepEqual(seedWithDetail.images, [
    { id: "img-1", name: "主图 1", previewUrl: "https://img/cover.png" },
    { id: "img-2", name: "主图 2", previewUrl: undefined },
  ]);

  // 无详情回退：从 product.specs / evidenceId / price 推导
  const seedFallback = catalogModel.buildWholesaleCloneSeed({ ...product, tiers: [] }, undefined);
  assert.equal(seedFallback.spuId, "off-1");
  assert.deepEqual(seedFallback.specKeys, ["颜色", "容积"]);
  assert.deepEqual(seedFallback.tiers, [{ threshold: 1, unitPrice: 38.5 }]);
  assert.equal(seedFallback.deliveryFeeYuan, "0");
  assert.equal(seedFallback.supplierCostYuan, "");
  assert.equal(seedFallback.fulfillmentMode, "COMPANY_WAREHOUSE");
  assert.deepEqual(seedFallback.images, [
    { id: "ev-fallback", name: "工业加厚收纳箱", previewUrl: "https://img/cover.png" },
  ]);
});

test("offersCatalogModel: 状态补丁、批量目标筛选、库存权限与去重列表合并保持不变量", () => {
  const base = { id: "p1", offerId: "off-1", status: "PUBLISHED", quoteStatus: "NORMAL", reason: "旧原因", updatedAt: "昨天" };
  const suspended = catalogModel.applyOfferStatusPatch(base, "SUSPENDED");
  assert.equal(suspended.status, "SUSPENDED");
  assert.equal(suspended.quoteStatus, "NORMAL");
  assert.equal(suspended.reason, "工作台下架");

  const resubmitted = catalogModel.applyOfferResubmitPatch(suspended);
  assert.equal(resubmitted.status, "PENDING_REVIEW");
  assert.equal(resubmitted.quoteStatus, "PENDING");
  assert.equal(resubmitted.reason, undefined);

  const list = [
    { id: "a", status: "PUBLISHED" },
    { id: "b", status: "SUSPENDED" },
    { id: "c", status: "REJECTED" },
    { id: "d", status: "PENDING_REVIEW" },
  ];
  const allSelected = new Set(["a", "b", "c", "d"]);
  assert.deepEqual(catalogModel.selectBatchSuspendTargets(list, allSelected).map((x) => x.id), ["a"]);
  assert.deepEqual(catalogModel.selectBatchResubmitTargets(list, allSelected).map((x) => x.id), ["b", "c"]);

  assert.equal(catalogModel.resolveOfferStatusLabel("PUBLISHED"), "在售");
  assert.equal(catalogModel.resolveOfferStatusLabel("SUSPENDED"), "已下架");
  assert.equal(catalogModel.resolveOfferStatusLabel("PENDING_REVIEW"), "待审核");
  assert.equal(catalogModel.resolveOfferStatusLabel("REJECTED"), "已驳回");

  assert.equal(
    catalogModel.hasOfferInventoryAccess(base, { canReadInventory: false, isLive: true, inventoryKnownIds: new Set(["p1"]) }),
    false,
  );
  assert.equal(
    catalogModel.hasOfferInventoryAccess(base, { canReadInventory: true, isLive: true, inventoryKnownIds: new Set(["off-1"]) }),
    true,
  );
  assert.deepEqual(
    catalogModel.appendUniqueOffers([{ id: "1" }], [{ id: "1" }, { id: "2" }]).map((x) => x.id),
    ["1", "2"],
  );
  assert.deepEqual(
    catalogModel.prependUniqueOffers([{ id: "1" }], [{ id: "2" }, { id: "1" }]).map((x) => x.id),
    ["2", "1"],
  );
});

test("offersCatalogModel: 类目提取、详情查找、代发判定与多分支状态补丁边界", () => {
  assert.deepEqual(
    catalogModel.extractOfferCategories([
      { category: "HARDWARE" },
      { category: "" },
      { category: "APPAREL" },
      { category: "HARDWARE" },
    ]),
    ["HARDWARE", "APPAREL"],
  );

  const detailByOffer = { id: "off-9", fulfillmentMode: "SUPPLIER_DROPSHIP" };
  const detailById = { id: "p-9", fulfillmentMode: "COMPANY_WAREHOUSE" };
  const details = new Map([
    ["off-9", detailByOffer],
    ["p-9", detailById],
  ]);
  assert.equal(catalogModel.resolveOfferDetail(details, { id: "p-9", offerId: "off-9" }), detailByOffer);
  assert.equal(catalogModel.resolveOfferDetail(details, { id: "p-9" }), detailById);
  assert.equal(catalogModel.isDropshipOffer({ stockSource: "OWN" }, detailByOffer), true);
  assert.equal(catalogModel.isDropshipOffer({ stockSource: "DROPSHIP" }, detailById), false);
  assert.equal(catalogModel.isDropshipOffer({ stockSource: "DROPSHIP" }, undefined), true);

  const base = { id: "p2", status: "REJECTED", quoteStatus: "ABNORMAL", reason: "资质缺失", updatedAt: "昨天" };
  const pending = catalogModel.applyOfferStatusPatch(base, "PENDING_REVIEW");
  assert.equal(pending.status, "PENDING_REVIEW");
  assert.equal(pending.quoteStatus, "PENDING");
  assert.equal(pending.reason, undefined);

  const published = catalogModel.applyOfferStatusPatch(base, "PUBLISHED");
  assert.equal(published.status, "PUBLISHED");
  assert.equal(published.quoteStatus, "NORMAL");
  assert.equal(published.reason, "资质缺失");

  const clamped = catalogModel.paginateOffers([{ id: "a" }, { id: "b" }], 0, 0);
  assert.equal(clamped.pages, 2);
  assert.equal(clamped.currentPage, 1);
  assert.deepEqual(clamped.visibleIds, ["a"]);
});
