import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const mpRoot = path.resolve(__dirname, "../../mini-program");

function flushPromises(rounds = 8) {
  let chain = Promise.resolve();
  for (let i = 0; i < rounds; i++) {
    chain = chain.then(() => new Promise<void>((r) => setImmediate(r)));
  }
  return chain;
}

function loadPageModule(
  relPath: string,
  wxOverrides?: Record<string, unknown>,
) {
  const fullPath = path.join(mpRoot, relPath);
  const prevWx = Object.getOwnPropertyDescriptor(globalThis, "wx");
  const prevPage = Object.getOwnPropertyDescriptor(globalThis, "Page");
  const storage = new Map<string, unknown>();
  const toasts: Array<{ title?: string; icon?: string }> = [];
  let capturedDef: Record<string, any> | null = null;

  const baseWx: Record<string, unknown> = {
    getStorageSync(key: string) {
      return storage.has(key) ? storage.get(key) : "";
    },
    setStorageSync(key: string, value: unknown) {
      storage.set(key, value);
    },
    removeStorageSync(key: string) {
      storage.delete(key);
    },
    stopPullDownRefresh() {},
    setNavigationBarTitle() {},
    showToast(opts: { title?: string; icon?: string }) {
      toasts.push(opts || {});
    },
    showModal(opts: { success?: (res: { confirm: boolean; cancel: boolean }) => void }) {
      if (opts && typeof opts.success === "function") {
        opts.success({ confirm: true, cancel: false });
      }
    },
    setTabBarBadge() {},
    removeTabBarBadge() {},
    request(opts: { url?: string; fail?: (err: { errMsg: string }) => void }) {
      if (opts && typeof opts.fail === "function") {
        opts.fail({ errMsg: "unmocked wx.request: " + (opts.url || "") });
      }
    },
  };

  Object.defineProperty(globalThis, "wx", {
    configurable: true,
    writable: true,
    value: Object.assign(baseWx, wxOverrides || {}),
  });
  Object.defineProperty(globalThis, "Page", {
    configurable: true,
    writable: true,
    value(def: Record<string, any>) {
      capturedDef = def;
    },
  });

  delete require.cache[fullPath];
  require(fullPath);

  if (!capturedDef) {
    throw new Error(`Page definition should be registered for ${relPath}`);
  }
  const def = capturedDef as Record<string, any>;

  const instance: Record<string, any> = Object.assign({}, def, {
    data: structuredClone(def.data || {}),
    setData(patch: Record<string, unknown>) {
      Object.assign(this.data, patch || {});
    },
  });

  const restore = () => {
    delete require.cache[fullPath];
    if (prevWx) {
      Object.defineProperty(globalThis, "wx", prevWx);
    } else {
      delete (globalThis as Record<string, unknown>).wx;
    }
    if (prevPage) {
      Object.defineProperty(globalThis, "Page", prevPage);
    } else {
      delete (globalThis as Record<string, unknown>).Page;
    }
  };

  return { page: instance, storage, toasts, restore };
}

describe("Lane 5B: 小程序登录、隐私文案、详情税票披露、分享成色、常购奇步长与纯清仓裁剪修复", () => {
  it("#646: 登录页副标题按部署场景动态计算（双场景/纯批发/纯清仓）且模板无硬编码", async () => {
    const api = require(path.join(mpRoot, "utils/api.js"));
    const origRequest = api.request;

    const cases = [
      {
        enabledScenes: ["WHOLESALE", "CLEARANCE"],
        expectedSub: "源头批发 · 企业清仓",
      },
      {
        enabledScenes: ["WHOLESALE"],
        expectedSub: "源头批发 · 直营批采",
      },
      {
        enabledScenes: ["CLEARANCE"],
        expectedSub: "企业清仓 · 工业尾货",
      },
    ];

    for (const tc of cases) {
      const { page, restore } = loadPageModule("subpackages/service/pages/login/index.js");
      try {
        api.request = async (reqPath: string) => {
          if (reqPath === "/api/health") {
            return {
              wechatLogin: true,
              enabledScenes: tc.enabledScenes,
            };
          }
          return {};
        };
        page.onShow();
        await flushPromises();
        expect(page.data.loginSubtitle).toBe(tc.expectedSub);
        expect(page.data.wholesaleEnabled).toBe(
          tc.enabledScenes.includes("WHOLESALE"),
        );
        expect(page.data.clearanceEnabled).toBe(
          tc.enabledScenes.includes("CLEARANCE"),
        );
      } finally {
        api.request = origRequest;
        restore();
      }
    }

    // 预加载缓存命中时同步刷新副标题，无闪烁
    const { page: cachedPage, storage, restore: restoreCached } =
      loadPageModule("subpackages/service/pages/login/index.js");
    try {
      storage.set("market.enabledScenes", ["WHOLESALE"]);
      api.request = async () => new Promise(() => {});
      cachedPage.onShow();
      expect(cachedPage.data.loginSubtitle).toBe("源头批发 · 直营批采");
    } finally {
      api.request = origRequest;
      restoreCached();
    }

    const loginWxml = fs.readFileSync(
      path.join(mpRoot, "subpackages/service/pages/login/index.wxml"),
      "utf8",
    );
    expect(loginWxml).toContain("{{loginSubtitle}}");
    expect(loginWxml).not.toContain("源头批发 · 企业清仓");
  });

  it("#648: 隐私协议页移除底层 wx API 名称并统一「获取微信地址」，errors.js 图片提示包含 WebP", () => {
    const privacyWxml = fs.readFileSync(
      path.join(mpRoot, "subpackages/service/pages/privacy/index.wxml"),
      "utf8",
    );
    expect(privacyWxml).not.toContain("wx.chooseAddress");
    expect(privacyWxml).not.toContain("wx.chooseMedia");
    expect(privacyWxml).not.toContain("导入微信收货地址");
    expect(privacyWxml).toContain("获取微信地址");

    const errors = require(path.join(mpRoot, "utils/errors.js"));
    expect(errors.MESSAGES.INVALID_FILE_ENCODING).toBe(
      "图片文件无法解析，请重新选择本地 JPG、PNG 或 WebP 图片",
    );
    expect(errors.MESSAGES.UNSUPPORTED_FILE_TYPE).toBe(
      "仅支持 JPG、PNG 或 WebP 格式图片",
    );
    expect(errors.message("INVALID_FILE_ENCODING", 422)).toContain("WebP");
    expect(errors.message("UNSUPPORTED_FILE_TYPE", 422)).toContain("WebP");
  });

  it("#673: 小程序商品详情页读取 /api/shops/{merchantId} 税票政策并披露，接口异常时优雅降级", async () => {
    const api = require(path.join(mpRoot, "utils/api.js"));
    const origRequest = api.request;

    // 1. 三方商家默认未开通线上开票
    {
      const { page, restore } = loadPageModule("subpackages/catalog/pages/detail/index.js");
      try {
        api.request = async (reqPath: string) => {
          if (reqPath === "/api/categories") return [];
          if (reqPath === "/api/catalog/off_673_a") {
            return {
              id: "off_673_a",
              scene: "WHOLESALE",
              title: "工业打包带",
              merchantId: "mer_3p_default",
              merchantName: "星辰包装店",
              sellerType: "MERCHANT",
              availability: "AVAILABLE",
              available: 100,
              minOrderQty: 5,
              purchaseStep: 1,
              priceCents: 1500,
              unit: "卷",
              tiers: [{ threshold: 5, unitPriceCents: 1500 }],
            };
          }
          if (reqPath === "/api/shops/mer_3p_default") {
            return {
              merchantId: "mer_3p_default",
              shopName: "星辰包装店",
              sellerType: "MERCHANT",
              taxPolicy: {
                priceTaxInclusive: true,
                supportedInvoiceTypes: [],
                freightInvoicable: false,
                issueLeadDays: 7,
              },
            };
          }
          return {};
        };
        page.onLoad({ id: "off_673_a" });
        await page.load("off_673_a");
        expect(page.data.taxPolicySummary).toBe(
          "报价含税 · 暂不支持线上电子开票",
        );
      } finally {
        api.request = origRequest;
        restore();
      }
    }

    // 2. 开通普票/专票且报价不含税、运费不计入开票、5个工作日开具
    {
      const { page, restore } = loadPageModule("subpackages/catalog/pages/detail/index.js");
      try {
        api.request = async (reqPath: string) => {
          if (reqPath === "/api/categories") return [];
          if (reqPath === "/api/catalog/off_673_b") {
            return {
              id: "off_673_b",
              scene: "WHOLESALE",
              title: "不锈钢货架",
              merchantId: "mer_3p_inv",
              merchantName: "华东仓储厂",
              sellerType: "FACTORY",
              availability: "AVAILABLE",
              available: 80,
              minOrderQty: 2,
              purchaseStep: 1,
              priceCents: 28000,
              unit: "组",
              tiers: [{ threshold: 2, unitPriceCents: 28000 }],
            };
          }
          if (reqPath === "/api/shops/mer_3p_inv") {
            return {
              merchantId: "mer_3p_inv",
              shopName: "华东仓储厂",
              sellerType: "FACTORY",
              taxPolicy: {
                priceTaxInclusive: false,
                supportedInvoiceTypes: ["NORMAL", "SPECIAL"],
                freightInvoicable: false,
                issueLeadDays: 5,
              },
            };
          }
          return {};
        };
        page.onLoad({ id: "off_673_b" });
        await page.load("off_673_b");
        expect(page.data.taxPolicySummary).toBe(
          "报价不含税 · 支持增值税普票/增值税专票 · 运费不计入开票 · 承诺 5 个工作日内开具",
        );

        // 商品变为不可售时清空税票摘要
        page.enterUnavailableState({ code: "LISTING_NOT_PUBLISHED" });
        expect(page.data.taxPolicySummary).toBe("");
      } finally {
        api.request = origRequest;
        restore();
      }
    }

    // 3. 店铺接口失败不阻断商品详情主流程
    {
      const { page, restore } = loadPageModule("subpackages/catalog/pages/detail/index.js");
      try {
        api.request = async (reqPath: string) => {
          if (reqPath === "/api/categories") return [];
          if (reqPath === "/api/catalog/off_673_c") {
            return {
              id: "off_673_c",
              scene: "WHOLESALE",
              title: "瓦楞纸箱",
              merchantId: "mer_err",
              merchantName: "异常店铺",
              availability: "AVAILABLE",
              available: 50,
              minOrderQty: 10,
              purchaseStep: 5,
              priceCents: 900,
              unit: "箱",
              tiers: [{ threshold: 10, unitPriceCents: 900 }],
            };
          }
          if (reqPath === "/api/shops/mer_err") {
            throw new Error("network down");
          }
          return {};
        };
        page.onLoad({ id: "off_673_c" });
        await page.load("off_673_c");
        expect(page.data.item?.title).toBe("瓦楞纸箱");
        expect(page.data.taxPolicySummary).toBe("");
        expect(page.data.error).toBe("");
      } finally {
        api.request = origRequest;
        restore();
      }
    }

    const detailWxml = fs.readFileSync(
      path.join(mpRoot, "subpackages/catalog/pages/detail/index.wxml"),
      "utf8",
    );
    expect(detailWxml).toContain('wx:if="{{taxPolicySummary}}"');
    expect(detailWxml).toContain("税票政策");
    expect(detailWxml).toContain("{{taxPolicySummary}}");
  });

  it("#676: shareCard.js 成色枚举与后端 DisclosureCondition 及 format.js 唯一权威对齐，永不泄露英文码", () => {
    const shareCard = require(path.join(mpRoot, "utils/shareCard.js"));
    const format = require(path.join(mpRoot, "utils/format.js"));

    const expectedEnums: Array<[string, string]> = [
      ["NEW_OVERSTOCK", "全新尾货"],
      ["DISPLAY_SAMPLE", "展示样品"],
      ["USED_EQUIPMENT", "二手设备"],
      ["MIXED_ASSETS", "组合尾货"],
      ["OTHER", "其他成色"],
    ];

    expect(Object.keys(shareCard.CONDITION_LABELS).sort()).toEqual(
      expectedEnums.map(([k]) => k).sort(),
    );
    expect(shareCard.CONDITION_LABELS.USED_GOOD).toBeUndefined();
    expect(shareCard.CONDITION_LABELS.NEAR_NEW).toBeUndefined();

    for (const [code, zh] of expectedEnums) {
      expect(format.label("condition", code)).toBe(zh);
      const payload = shareCard.buildProductSharePayload({
        id: "lot_" + code,
        scene: "CLEARANCE",
        title: "工厂清仓设备",
        unit: "台",
        priceCents: 188000,
        disclosure: { condition: code },
      });
      expect(payload.title).toBe(`【企业清仓·${zh}】工厂清仓设备 ¥1880.00/台`);
      expect(payload.title).not.toContain(code);
    }

    // 即使遇到未知大写枚举码也兜底中文，不直出原始英文枚举
    const fallbackPayload = shareCard.buildProductSharePayload({
      id: "lot_unknown",
      scene: "CLEARANCE",
      title: "未知成色资产",
      unit: "套",
      priceCents: 50000,
      disclosure: { condition: "LEGACY_UNKNOWN_CODE" },
    });
    expect(fallbackPayload.title).not.toContain("LEGACY_UNKNOWN_CODE");
    expect(fallbackPayload.title).toContain("【企业清仓·其他成色】");
  });

  it("#678 + #680: frequentCart 纯函数正确处理混批免起批低库存、奇步长对齐、库存封顶与批量抗毒化", () => {
    const {
      resolveFrequentEffectiveMin,
      computeFrequentCartAddPlan,
      planFrequentBatchCartAdd,
    } = require(path.join(mpRoot, "pages/mine/frequentCart.js"));

    // #678: 后端下发 mixedWaivable=true, effectiveMinQty=1，库存 5 < minOrderQty 10
    const mixedLowStock = {
      listingId: "off_mixed_low",
      scene: "WHOLESALE",
      purchasable: true,
      minOrderQty: 10,
      purchaseStep: 1,
      available: 5,
      mixedWaivable: true,
      effectiveMinQty: 1,
    };
    expect(resolveFrequentEffectiveMin(mixedLowStock)).toMatchObject({
      effectiveMinQty: 1,
      mixedWaivable: true,
    });
    expect(computeFrequentCartAddPlan(mixedLowStock, { items: [] })).toMatchObject({
      status: "ADD",
      delta: 1,
      targetQty: 1,
    });

    // #678 兼容旧版 DTO（未透出 mixedWaivable/effectiveMinQty，但 purchasable=true 且 available < minOrderQty）
    const legacyMixedLowStock = {
      listingId: "off_legacy_low",
      scene: "WHOLESALE",
      purchasable: true,
      minOrderQty: 10,
      purchaseStep: 2,
      available: 5,
    };
    expect(computeFrequentCartAddPlan(legacyMixedLowStock, 0)).toMatchObject({
      status: "ADD",
      delta: 2,
      targetQty: 2,
      mixedWaivable: true,
    });
    // 车内已有 2，加 1 步到 4；车内已有 4，剩余库存 5 不足下一合法步长 6 -> MAX_STOCK（严禁发 delta=1 撞 422）
    expect(computeFrequentCartAddPlan(legacyMixedLowStock, 2)).toMatchObject({
      status: "ADD",
      delta: 2,
      targetQty: 4,
    });
    expect(computeFrequentCartAddPlan(legacyMixedLowStock, 4)).toMatchObject({
      status: "MAX_STOCK",
      delta: 0,
      targetQty: 4,
    });

    // #680: 奇步长商品（minOrderQty=3, purchaseStep=2, 合法序列 3,5,7...）
    const oddStepItem = {
      listingId: "off_odd_step",
      scene: "WHOLESALE",
      purchasable: true,
      minOrderQty: 3,
      purchaseStep: 2,
      available: 20,
      mixedWaivable: false,
      effectiveMinQty: 3,
    };
    expect(computeFrequentCartAddPlan(oddStepItem, 0)).toMatchObject({
      status: "ADD",
      delta: 3,
      targetQty: 3,
    });
    expect(computeFrequentCartAddPlan(oddStepItem, 3)).toMatchObject({
      status: "ADD",
      delta: 2,
      targetQty: 5,
    });
    expect(computeFrequentCartAddPlan(oddStepItem, 5)).toMatchObject({
      status: "ADD",
      delta: 2,
      targetQty: 7,
    });
    // 若车内数量非对齐（如 4），自动对齐到 7（delta=3）
    expect(computeFrequentCartAddPlan(oddStepItem, 4)).toMatchObject({
      status: "ADD",
      delta: 3,
      targetQty: 7,
      adjusted: true,
    });
    // 库存 4 且车内已有 3，下一合法步长 5 > 4 -> MAX_STOCK
    expect(
      computeFrequentCartAddPlan({ ...oddStepItem, available: 4 }, 3),
    ).toMatchObject({
      status: "MAX_STOCK",
      delta: 0,
      targetQty: 3,
    });

    // 批量加车抗毒化：含 1 款已达库存上限 + 1 款混批低库存 + 1 款奇步长车内已有
    const cappedItem = {
      listingId: "off_capped",
      scene: "WHOLESALE",
      purchasable: true,
      minOrderQty: 5,
      purchaseStep: 5,
      available: 5,
    };
    const cartSnapshot = {
      items: [
        { listingId: "off_odd_step", quantity: 3 },
        { listingId: "off_capped", quantity: 5 },
      ],
    };
    const batch = planFrequentBatchCartAdd(
      [mixedLowStock, oddStepItem, cappedItem],
      cartSnapshot,
    );
    expect(batch.mutations).toEqual([
      { listingId: "off_mixed_low", delta: 1, selected: true },
      { listingId: "off_odd_step", delta: 2, selected: true },
    ]);
    expect(batch.skippedMaxStockCount).toBe(1);
    expect(batch.skippedCount).toBe(1);
  });

  it("#678 + #680: pages/account 常购单款重复加车与一键全加车均读取实时进货车并过滤封顶商品", async () => {
    const api = require(path.join(mpRoot, "utils/api.js"));
    const origRequest = api.request;
    const origCommand = api.command;
    const { page, storage, toasts, restore } = loadPageModule(
      "pages/mine/index.js",
    );

    const commands: Array<{ name: string; payload: any }> = [];
    const cartQtyById: Record<string, number> = {};

    try {
      storage.set("market.session.v2", { token: "tok_5b", userId: "usr_buyer_5b" });
      api.request = async (reqPath: string) => {
        if (reqPath === "/api/health") {
          return { enabledScenes: ["WHOLESALE", "CLEARANCE"] };
        }
        if (reqPath.startsWith("/api/frequent-items")) {
          return {
            items: [
              {
                listingId: "off_mixed_low",
                scene: "WHOLESALE",
                title: "防震气泡膜",
                merchantName: "包装厂",
                unit: "卷",
                orderCount: 2,
                totalPurchasedQty: 20,
                currentPriceCents: 1800,
                lastUnitPriceCents: 1800,
                purchasable: true,
                available: 5,
                minOrderQty: 10,
                purchaseStep: 1,
                mixedWaivable: true,
                effectiveMinQty: 1,
              },
              {
                listingId: "off_odd",
                scene: "WHOLESALE",
                title: "工业胶带",
                merchantName: "包装厂",
                unit: "箱",
                orderCount: 1,
                totalPurchasedQty: 3,
                currentPriceCents: 3500,
                lastUnitPriceCents: 3500,
                purchasable: true,
                available: 20,
                minOrderQty: 3,
                purchaseStep: 2,
              },
              {
                listingId: "off_full",
                scene: "WHOLESALE",
                title: "封顶纸箱",
                merchantName: "包装厂",
                unit: "捆",
                orderCount: 1,
                totalPurchasedQty: 5,
                currentPriceCents: 2200,
                lastUnitPriceCents: 2200,
                purchasable: true,
                available: 5,
                minOrderQty: 5,
                purchaseStep: 5,
              },
            ],
          };
        }
        if (reqPath === "/api/cart") {
          return {
            items: Object.entries(cartQtyById).map(([listingId, quantity]) => ({
              listingId,
              quantity,
            })),
          };
        }
        return {};
      };
      api.command = async (name: string, payload: any) => {
        commands.push({ name, payload });
        if (name === "cart.batchChange" && Array.isArray(payload?.items)) {
          for (const it of payload.items) {
            cartQtyById[it.listingId] =
              (cartQtyById[it.listingId] || 0) + Number(it.delta || 0);
          }
          return {
            items: Object.entries(cartQtyById).map(([listingId, quantity]) => ({
              listingId,
              quantity,
            })),
          };
        }
        return {};
      };

      page.onShow();
      await flushPromises();

      // 校验混批低库存商品展示 effectiveMinQty 而非矛盾的 10 卷起批
      const lowItem = page.data.frequentItems.find(
        (i: any) => i.listingId === "off_mixed_low",
      );
      expect(lowItem.effectiveMinQty).toBe(1);
      expect(lowItem.quickAddLabel).toBe("混批按1卷加车");
      expect(lowItem.statusSummaryText).toContain("混批1卷起加");

      // 连续两次点击奇步长商品「加进货车」：第一次 delta=3，第二次读车后 delta=2（目标 5）
      await page.quickAddFrequent({
        currentTarget: { dataset: { listingId: "off_odd", qty: 3 } },
      });
      await page.quickAddFrequent({
        currentTarget: { dataset: { listingId: "off_odd", qty: 3 } },
      });
      expect(commands[0]).toEqual({
        name: "cart.batchChange",
        payload: { items: [{ listingId: "off_odd", delta: 3 }] },
      });
      expect(commands[1]).toEqual({
        name: "cart.batchChange",
        payload: { items: [{ listingId: "off_odd", delta: 2 }] },
      });

      // 预设封顶纸箱已在车内达到库存 5，再点一键全加进货车
      cartQtyById.off_full = 5;
      commands.length = 0;
      toasts.length = 0;
      await page.quickAddAllFrequent();

      expect(commands).toHaveLength(1);
      expect(commands[0]).toEqual({
        name: "cart.batchChange",
        payload: {
          items: [
            { listingId: "off_mixed_low", delta: 1, selected: true },
            { listingId: "off_odd", delta: 2, selected: true },
          ],
        },
      });
      expect(toasts.at(-1)?.title).toContain("已加入 2 款");
      expect(toasts.at(-1)?.title).toContain("1 款已达库存上限");

      // 全部商品均达到最大可售库存时，不再调用 cart.batchChange
      cartQtyById.off_mixed_low = 5;
      cartQtyById.off_odd = 19; // 下一合法步长 21 > 20
      commands.length = 0;
      toasts.length = 0;
      await page.quickAddAllFrequent();
      expect(commands).toHaveLength(0);
      expect(toasts.at(-1)?.title).toContain("最大可售库存");
    } finally {
      api.request = origRequest;
      api.command = origCommand;
      restore();
    }
  });

  it("#681: 纯清仓部署（ENABLED_SCENES=CLEARANCE）下首页裁剪拿样/混批且禁用旧态，我的页常购空态跳清仓", async () => {
    const api = require(path.join(mpRoot, "utils/api.js"));
    const origRequest = api.request;

    // 1. 首页纯清仓裁剪与状态防激活
    {
      const { page: homePage, restore } = loadPageModule("pages/home/index.js");
      const catalogUrls: string[] = [];
      try {
        api.request = async (reqPath: string) => {
          if (reqPath === "/api/health") {
            return { enabledScenes: ["CLEARANCE"] };
          }
          if (reqPath === "/api/categories") return [];
          if (reqPath.startsWith("/api/catalog?")) {
            catalogUrls.push(reqPath);
            return { items: [], nextCursor: "" };
          }
          return {};
        };

        // 预设残留批发筛选态，加载后必须强制清零且不得带入 /api/catalog 请求
        homePage.setData({ sampleOnly: true, mixedBatchOnly: true });
        homePage.onLoad();
        await flushPromises();

        expect(homePage.data.wholesaleEnabled).toBe(false);
        expect(homePage.data.clearanceEnabled).toBe(true);
        expect(homePage.data.homeBrandSub).toBe("企业清仓 · 工业尾货");
        expect(homePage.data.sampleOnly).toBe(false);
        expect(homePage.data.mixedBatchOnly).toBe(false);
        expect(catalogUrls.length).toBeGreaterThan(0);
        expect(catalogUrls.every((u) => !u.includes("sampleOnly"))).toBe(true);
        expect(catalogUrls.every((u) => !u.includes("mixedBatchOnly"))).toBe(
          true,
        );

        // 点击拿样/混批在纯清仓部署下不得激活
        const countBefore = catalogUrls.length;
        await homePage.toggleSampleOnly();
        await homePage.toggleMixedBatchOnly();
        expect(homePage.data.sampleOnly).toBe(false);
        expect(homePage.data.mixedBatchOnly).toBe(false);
        expect(catalogUrls.length).toBe(countBefore);
      } finally {
        api.request = origRequest;
        restore();
      }
    }

    // 2. 首页 WXML 对保留的批发混批金刚区与能力筛选条均加 wx:if="{{wholesaleEnabled}}"，且已清理无实操链路的“支持拿样”入口
    const homeWxml = fs.readFileSync(
      path.join(mpRoot, "pages/home/index.wxml"),
      "utf8",
    );
    expect(homeWxml).not.toContain("支持拿样");
    expect(homeWxml).toContain(
      'wx:if="{{wholesaleEnabled}}" class="kingkong-item {{mixedBatchOnly',
    );
    expect(homeWxml).toContain(
      'wx:if="{{wholesaleEnabled}}" class="filter-toggle {{mixedBatchOnly',
    );
    expect(homeWxml).toContain("kingkong-grid-2");

    // 3. 我的页常购空态在纯清仓下跳转 /pages/clearance/index「去逛企业清仓」
    {
      const { page: accountPage, restore } = loadPageModule(
        "pages/mine/index.js",
      );
      try {
        api.clearSession();
        api.request = async (reqPath: string) => {
          if (reqPath === "/api/health") {
            return { enabledScenes: ["CLEARANCE"] };
          }
          return {};
        };
        accountPage.onShow();
        await flushPromises();
        expect(accountPage.data.wholesaleEnabled).toBe(false);
        expect(accountPage.data.clearanceEnabled).toBe(true);
        expect(accountPage.data.emptyBrowseUrl).toBe("/subpackages/catalog/pages/clearance/index");
        expect(accountPage.data.emptyBrowseText).toBe("去逛企业清仓");
      } finally {
        api.request = origRequest;
        restore();
      }
    }

    const accountWxml = fs.readFileSync(
      path.join(mpRoot, "pages/mine/index.wxml"),
      "utf8",
    );
    expect(accountWxml).toContain('url="{{emptyBrowseUrl}}"');
    expect(accountWxml).toContain("{{emptyBrowseText}}");
    expect(accountWxml).not.toContain('url="/pages/wholesale/index"');
  });
});
