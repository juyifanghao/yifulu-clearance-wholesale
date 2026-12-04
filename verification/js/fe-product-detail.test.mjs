import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const React = admin("react");
const { renderToStaticMarkup } = admin("react-dom/server");

const srcRoot = fileURLToPath(
  new URL("../../clients/admin-web/src/", import.meta.url),
).replaceAll("\\", "/");

async function loadProductDetailModules() {
  const entry = "virtual:product-detail-test";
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
            name: "product-detail-test-entry",
            resolveId(id) {
              if (id === entry) return "\0" + entry;
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export { ProductDetailModal } from "/@fs/${srcRoot}pages/storefront/ProductDetailModal.tsx";`,
                  `export * as detailMatrix from "/@fs/${srcRoot}pages/storefront/product-detail/productDetailMatrix.ts";`,
                  `export { ProductInquiryDrawer } from "/@fs/${srcRoot}pages/storefront/product-detail/ProductInquiryDrawer.tsx";`,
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

const { ProductDetailModal, detailMatrix, ProductInquiryDrawer } =
  await loadProductDetailModules();

const BASE_CATEGORIES = [
  { code: "SHELVING", name: "商超货架", enabled: true },
  { code: "PACKAGING", name: "包装耗材", enabled: true },
];

function noop() {}

function baseProps(initialItem, overrides = {}) {
  return {
    initialItem,
    categories: BASE_CATEGORIES,
    isLoggedIn: true,
    onClose: noop,
    onGoHome: noop,
    onSelectCategory: noop,
    onOpenShop: noop,
    onBuyNow: noop,
    onAddBatchToCart: async () => {},
    onRequireLogin: noop,
    onOpenMyQuotes: noop,
    onNotify: noop,
    ...overrides,
  };
}

const CLEARANCE_TAKE_ALL = {
  id: "lst_clr_1",
  scene: "CLEARANCE",
  merchantId: "m_1",
  merchantName: "易富路自营仓",
  sellerType: "SELF_OPERATED",
  available: 1,
  availability: "AVAILABLE",
  title: "义乌仓 9成新重型货架整批",
  category: "SHELVING",
  priceCents: 680000,
  saleMode: "TAKE_ALL",
  negotiable: true,
  deliveryMethods: ["SHIP", "PICKUP"],
  deliveryFeeCents: 0,
  fulfillmentMode: "COMPANY_WAREHOUSE",
  expiresAt: "2099-12-31T15:59:59Z",
  disclosure: {
    condition: "LIKE_NEW",
    manufactureYear: 2024,
    publicLocation: "浙江义乌国际商贸城仓储中心",
    defects: "轻微搬运划痕",
    handoverTerms: "支持门店自提当面验货",
    afterSalesTerms: "按实拍清单交接",
  },
  assets: [
    { name: "重型双面货架主架", quantity: 12, unit: "组" },
    { name: "加厚层板", quantity: 48, unit: "块" },
  ],
  pickupPoints: [
    {
      id: "pp_1",
      merchantId: "m_1",
      name: "义乌一区自提点",
      address: "义乌市稠州北路 88 号",
      contactPhone: "13800001111",
      businessHours: "09:00-18:00",
    },
  ],
};

const WHOLESALE_SINGLE = {
  id: "lst_ws_single",
  scene: "WHOLESALE",
  merchantId: "m_2",
  merchantName: "义乌纸箱源头厂",
  sellerType: "FACTORY",
  available: 500,
  availability: "AVAILABLE",
  title: "五层加厚邮政快递纸箱 3号",
  category: "PACKAGING",
  priceCents: 350,
  unit: "箱",
  minOrderQty: 10,
  purchaseStep: 5,
  specs: { 规格: "3号 43x21x27cm", 材质: "五层瓦楞" },
  tiers: [
    { threshold: 10, unitPriceCents: 350 },
    { threshold: 50, unitPriceCents: 300 },
    { threshold: 100, unitPriceCents: 260 },
  ],
  deliveryMethods: ["SHIP"],
  deliveryFeeCents: 1500,
  fulfillmentMode: "SUPPLIER_DROPSHIP",
  description: "源头工厂直供五层加强纸箱。",
};

const WHOLESALE_MULTI = {
  id: "lst_sku_a",
  scene: "WHOLESALE",
  merchantId: "m_2",
  merchantName: "义乌纸箱源头厂",
  sellerType: "FACTORY",
  available: 200,
  availability: "AVAILABLE",
  title: "高透封箱胶带多规格批发",
  category: "PACKAGING",
  priceCents: 1200,
  unit: "箱",
  minOrderQty: 5,
  purchaseStep: 5,
  mixedGroupId: "mix_1",
  mixedPolicy: {
    id: "mix_1",
    enabled: true,
    thresholdType: "QUANTITY",
    minimum: 10,
    waiveSkuMinimum: true,
    quantityUnit: "箱",
  },
  tiers: [
    { threshold: 5, unitPriceCents: 1200 },
    { threshold: 20, unitPriceCents: 1050 },
  ],
  deliveryMethods: ["SHIP", "PICKUP"],
  deliveryFeeCents: 0,
  fulfillmentMode: "COMPANY_WAREHOUSE",
  siblingSkus: [
    {
      listingId: "lst_sku_a",
      offerId: "off_a",
      skuCode: "TAPE-45",
      title: "45mm 透明胶带",
      specs: { 宽度: "45mm", 颜色: "透明" },
      unit: "箱",
      minOrderQty: 5,
      purchaseStep: 5,
      tiers: [
        { threshold: 5, unitPriceCents: 1200 },
        { threshold: 20, unitPriceCents: 1050 },
      ],
      priceCents: 1200,
      mixedGroupId: "mix_1",
      fulfillmentMode: "COMPANY_WAREHOUSE",
      deliveryFeeCents: 0,
      available: 200,
      availability: "AVAILABLE",
    },
    {
      listingId: "lst_sku_b",
      offerId: "off_b",
      skuCode: "TAPE-60",
      title: "60mm 米黄胶带",
      specs: { 宽度: "60mm", 颜色: "米黄" },
      unit: "箱",
      minOrderQty: 5,
      purchaseStep: 5,
      tiers: [
        { threshold: 5, unitPriceCents: 1500 },
        { threshold: 20, unitPriceCents: 1350 },
      ],
      priceCents: 1500,
      mixedGroupId: "mix_1",
      fulfillmentMode: "SUPPLIER_DROPSHIP",
      deliveryFeeCents: 800,
      available: 80,
      availability: "AVAILABLE",
    },
  ],
};

test("ProductDetailModal characterization: clearance TAKE_ALL renders manifest, pickup stores, and bid modal when initialAction=bid", () => {
  const html = renderToStaticMarkup(
    React.createElement(
      ProductDetailModal,
      baseProps(CLEARANCE_TAKE_ALL, { initialAction: "bid" }),
    ),
  );
  assert.match(html, /整批打包一口价/);
  assert.match(html, /6,800\.00/);
  assert.match(html, /支持在线议价/);
  assert.match(html, /1 整批/);
  assert.match(html, /实物交接清单/);
  assert.match(html, /重型双面货架主架/);
  assert.match(html, /加厚层板/);
  assert.match(html, /成色与验货说明/);
  assert.match(html, /提货与交易保障/);
  assert.match(html, /义乌一区自提点/);
  assert.match(html, /在线出价议价/);
  assert.match(html, /提交议价申请/);
  assert.match(html, /预约看货/);
  assert.doesNotMatch(html, /加入进货单/);
});

test("ProductDetailModal characterization: non-negotiable clearance hides bid modal even when initialAction=bid", () => {
  const html = renderToStaticMarkup(
    React.createElement(
      ProductDetailModal,
      baseProps(
        {
          ...CLEARANCE_TAKE_ALL,
          negotiable: false,
          deliveryMethods: ["SHIP"],
        },
        { initialAction: "bid" },
      ),
    ),
  );
  assert.doesNotMatch(html, /在线出价议价/);
  assert.doesNotMatch(html, /支持在线议价/);
  assert.doesNotMatch(html, /义乌一区自提点/);
  assert.match(html, /预约看货/);
});

test("ProductDetailModal characterization: single-SKU wholesale renders tiers, upsell hint, specs, and wholesale tabs", () => {
  const html = renderToStaticMarkup(
    React.createElement(ProductDetailModal, baseProps(WHOLESALE_SINGLE)),
  );
  assert.match(html, /源头阶梯批发/);
  assert.match(html, /五层加厚邮政快递纸箱 3号/);
  assert.match(html, /3号 43x21x27cm/);
  assert.match(html, /10箱起批/);
  assert.match(html, /每次加减 5箱/);
  assert.match(html, /一键凑够50/);
  assert.match(html, /商品详情与参数/);
  assert.match(html, /采购说明/);
  assert.match(html, /源头工厂直供五层加强纸箱/);
  assert.match(html, /加入进货单/);
  assert.match(html, /立即订购/);
  assert.doesNotMatch(html, /预约看货/);
});

test("ProductDetailModal characterization: multi-SKU wholesale renders sibling matrix table and live batch summary", () => {
  const html = renderToStaticMarkup(
    React.createElement(ProductDetailModal, baseProps(WHOLESALE_MULTI)),
  );
  assert.match(html, /多规格源头批发/);
  assert.match(html, /选择规格（2 款）/);
  assert.match(html, /45mm · 透明/);
  assert.match(html, /60mm · 米黄/);
  assert.match(html, /已选 <b>1<\/b> 款规格/);
  assert.match(html, /共 <b>5<\/b> 箱/);
  assert.match(html, /<strong class="sf-price-whole">60<\/strong><span class="sf-price-fraction">\.00<\/span>/);
  assert.match(html, /可先加入进货单与本店其他商品凑混批/);
});

test("productDetailMatrix: computes tier pricing, quantity/amount mixed policies, waiver, and step/stock errors", () => {
  const siblings = WHOLESALE_MULTI.siblingSkus;

  // Empty selection blocks both Buy Now and Add to Cart
  const empty = detailMatrix.computeProductDetailMatrix({
    isMultiSku: true,
    siblings,
    skuDrafts: { lst_sku_a: "0", lst_sku_b: "0" },
    mixedPolicy: WHOLESALE_MULTI.mixedPolicy,
    unit: "箱",
  });
  assert.equal(empty.selectedSkuCount, 0);
  assert.match(empty.buyNowError, /至少选择 1 款/);
  assert.equal(empty.addCartError, empty.buyNowError);

  // Single SKU meets own minOrderQty (5) but falls short of QUANTITY mixed policy (10):
  // Buy Now blocked with mixed-policy message, Add to Cart allowed to accumulate in cart.
  const singleUnderMix = detailMatrix.computeProductDetailMatrix({
    isMultiSku: true,
    siblings,
    skuDrafts: { lst_sku_a: "5", lst_sku_b: "0" },
    mixedPolicy: WHOLESALE_MULTI.mixedPolicy,
    unit: "箱",
  });
  assert.equal(singleUnderMix.selectedSkuCount, 1);
  assert.equal(singleUnderMix.totalQty, 5);
  assert.equal(singleUnderMix.totalCents, 6000);
  assert.equal(singleUnderMix.mixSatisfied, false);
  assert.equal(singleUnderMix.waiveMin, false);
  assert.match(singleUnderMix.buyNowError, /满同店混批门槛 10箱/);
  assert.equal(singleUnderMix.addCartError, "");

  // Two SKUs below individual minOrderQty (e.g. min=10, step=2) with waiveSkuMinimum=true
  // and combined qty >= 10 unlock waiveMin and tier pricing cleanly.
  const skuHighMin = siblings.map((sku) => ({
    ...sku,
    minOrderQty: 10,
    purchaseStep: 2,
  }));
  const waived = detailMatrix.computeProductDetailMatrix({
    isMultiSku: true,
    siblings: skuHighMin,
    skuDrafts: { lst_sku_a: "6", lst_sku_b: "4" },
    mixedPolicy: {
      id: "mix_1",
      enabled: true,
      thresholdType: "QUANTITY",
      minimum: 10,
      waiveSkuMinimum: true,
      quantityUnit: "箱",
    },
    unit: "箱",
  });
  assert.equal(waived.mixSatisfied, true);
  assert.equal(waived.waiveMin, true);
  assert.equal(waived.buyNowError, "");
  assert.equal(waived.addCartError, "");

  // Single SKU with qty >= 10 still cannot waive SKU min (needs >= 2 SKUs)
  const singleCannotWaive = detailMatrix.computeProductDetailMatrix({
    isMultiSku: true,
    siblings: skuHighMin,
    skuDrafts: { lst_sku_a: "8", lst_sku_b: "0" },
    mixedPolicy: {
      id: "mix_1",
      enabled: true,
      thresholdType: "QUANTITY",
      minimum: 6,
      waiveSkuMinimum: true,
      quantityUnit: "箱",
    },
    unit: "箱",
  });
  assert.equal(singleCannotWaive.mixSatisfied, true);
  assert.equal(singleCannotWaive.waiveMin, false);
  assert.match(singleCannotWaive.buyNowError, /最低 10箱 起批/);
  // Under waiveSkuMinimum=true, Add to Cart permits below-min multiple of step to combine in cart
  assert.equal(singleCannotWaive.addCartError, "");

  // AMOUNT policy threshold check + stock overflow + tier match
  const amountSiblings = siblings.map((sku) => ({
    ...sku,
    mixedGroupId: "mix_amt",
  }));
  const amountUnder = detailMatrix.computeProductDetailMatrix({
    isMultiSku: true,
    siblings: amountSiblings,
    skuDrafts: { lst_sku_a: "20", lst_sku_b: "0" },
    mixedPolicy: {
      id: "mix_amt",
      enabled: true,
      thresholdType: "AMOUNT",
      minimum: 50000,
      waiveSkuMinimum: false,
    },
    unit: "箱",
  });
  assert.equal(amountUnder.entries[0].unitCents, 1050);
  assert.equal(amountUnder.totalCents, 21000);
  assert.match(amountUnder.buyNowError, /满混批金额 ¥500\.00/);
  assert.equal(amountUnder.addCartError, "");

  const overStock = detailMatrix.computeProductDetailMatrix({
    isMultiSku: true,
    siblings,
    skuDrafts: { lst_sku_a: "205", lst_sku_b: "0" },
    mixedPolicy: undefined,
    unit: "箱",
  });
  assert.match(overStock.buyNowError, /库存仅剩 200箱/);
  assert.equal(overStock.addCartError, overStock.buyNowError);
});

test("productDetailMatrix: step, snap, skuLabelOf, and ProductInquiryDrawer visit render", () => {
  const sku = WHOLESALE_MULTI.siblingSkus[0];
  assert.equal(detailMatrix.skuLabelOf(sku), "45mm · 透明");
  assert.equal(
    detailMatrix.skuLabelOf({ ...sku, specs: {}, title: "" }),
    "TAPE-45",
  );
  assert.equal(detailMatrix.defaultInitialQty(CLEARANCE_TAKE_ALL), 1);
  assert.equal(detailMatrix.defaultInitialQty(WHOLESALE_SINGLE), 10);

  // Step from 0 jumps to min (or step when waived), decrement below min returns 0
  assert.equal(detailMatrix.computeSteppedMatrixQty(sku, "0", 1, false), 5);
  assert.equal(detailMatrix.computeSteppedMatrixQty(sku, "5", 1, false), 10);
  assert.equal(detailMatrix.computeSteppedMatrixQty(sku, "5", -1, false), 0);
  assert.equal(
    detailMatrix.computeSteppedMatrixQty({ ...sku, available: 0 }, "0", 1, false),
    null,
  );
  assert.equal(detailMatrix.computeSnappedMatrixQty(sku, "7", false), 5);
  assert.equal(detailMatrix.computeSnappedMatrixQty(sku, "13", false), 10);
  assert.equal(detailMatrix.computeSnappedMatrixQty(sku, "0", false), 0);

  const visitHtml = renderToStaticMarkup(
    React.createElement(ProductInquiryDrawer, {
      mode: "visit",
      openToken: 1,
      hidden: false,
      detail: CLEARANCE_TAKE_ALL,
      isTakeAll: true,
      safeQty: 1,
      parsedQty: 1,
      minQty: 1,
      stepQty: 1,
      unit: "批",
      estTotalCents: 680000,
      isLoggedIn: true,
      onClose: noop,
      onRequireLogin: noop,
      onOpenMyQuotes: noop,
      onUnavailable: noop,
      onNotify: noop,
    }),
  );
  assert.match(visitHtml, /预约现场看货/);
  assert.match(visitHtml, /浙江义乌国际商贸城仓储中心/);
  assert.match(visitHtml, /确认预约看货/);
});
