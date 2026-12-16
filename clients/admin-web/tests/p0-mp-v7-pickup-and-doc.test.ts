import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const requireCjs = createRequire(import.meta.url);
const MP_ROOT = path.resolve(__dirname, "../../mini-program");

function loadFreshMpModules() {
  const relPaths = [
    "config.js",
    "generated/commands.js",
    "utils/errors.js",
    "utils/txRecovery.js",
    "utils/api.js",
    "utils/format.js",
    "utils/catalog.js",
    "utils/cartBadge.js",
    "utils/storage.js",
    "utils/ui.js",
    "utils/listingAvailability.js",
    "utils/clearanceValidity.js",
    "utils/invoice.js",
    "utils/receipt.js",
    "utils/orderView.js",
    "utils/orderDocument.js",
    "utils/orderDetailModel.js",
    "utils/checkoutCartSync.js",
    "utils/checkoutContext.js",
    "utils/checkoutOrderSubmit.js",
  ];
  for (const rel of relPaths) {
    delete requireCjs.cache[path.join(MP_ROOT, rel)];
  }
  return {
    config: requireCjs(path.join(MP_ROOT, "config.js")) as {
      apiBase: string;
      allowDevelopmentPassword: boolean;
    },
    api: requireCjs(path.join(MP_ROOT, "utils/api.js")) as Record<string, any>,
    ui: requireCjs(path.join(MP_ROOT, "utils/ui.js")) as Record<string, any>,
    checkoutContext: requireCjs(
      path.join(MP_ROOT, "utils/checkoutContext.js"),
    ) as Record<string, any>,
    orderDetailModel: requireCjs(
      path.join(MP_ROOT, "utils/orderDetailModel.js"),
    ) as Record<string, any>,
    orderDocument: requireCjs(
      path.join(MP_ROOT, "utils/orderDocument.js"),
    ) as Record<string, any>,
  };
}

function createPageHarness(
  relPagePath: string,
  options?: {
    apiBase?: string;
    session?: { token: string; userId: string } | null;
    wxOverrides?: Record<string, unknown>;
  },
) {
  const storage = new Map<string, unknown>();
  if (options?.session !== null) {
    storage.set(
      "market.session.v2",
      options?.session ?? { token: "tok_v7", userId: "usr_v7_buyer" },
    );
  }
  storage.set("market.cart.badge", 0);

  const clipboardCopies: string[] = [];
  const toasts: Array<{ title?: string; icon?: string }> = [];
  const requestCalls: Array<Record<string, any>> = [];
  const uploadCalls: Array<Record<string, any>> = [];
  const downloadCalls: Array<Record<string, any>> = [];
  let pageDef: Record<string, any> | null = null;

  const prevWx = Object.getOwnPropertyDescriptor(globalThis, "wx");
  const prevPage = Object.getOwnPropertyDescriptor(globalThis, "Page");

  const baseWx: Record<string, unknown> = {
    getStorageSync(key: string) {
      return storage.has(key) ? storage.get(key) : "";
    },
    setStorageSync(key: string, val: unknown) {
      storage.set(key, val);
    },
    removeStorageSync(key: string) {
      storage.delete(key);
    },
    showToast(opts: { title?: string; icon?: string }) {
      toasts.push(opts || {});
    },
    showModal(opts: {
      success?: (res: { confirm: boolean; cancel: boolean }) => void;
    }) {
      opts.success?.({ confirm: true, cancel: false });
    },
    setClipboardData(opts: { data: string; success?: () => void }) {
      clipboardCopies.push(opts.data);
      opts.success?.();
    },
    stopPullDownRefresh() {},
    setNavigationBarTitle() {},
    setTabBarBadge() {},
    removeTabBarBadge() {},
    navigateTo() {},
    redirectTo() {},
    switchTab() {},
    request(opts: Record<string, any>) {
      requestCalls.push(opts);
      opts.fail?.({ errMsg: "unmocked wx.request: " + opts.url });
    },
    uploadFile(opts: Record<string, any>) {
      uploadCalls.push(opts);
      opts.fail?.({ errMsg: "unmocked wx.uploadFile: " + opts.url });
    },
    downloadFile(opts: Record<string, any>) {
      downloadCalls.push(opts);
      opts.fail?.({ errMsg: "unmocked wx.downloadFile: " + opts.url });
    },
  };

  Object.defineProperty(globalThis, "wx", {
    configurable: true,
    writable: true,
    value: Object.assign(baseWx, options?.wxOverrides ?? {}),
  });
  Object.defineProperty(globalThis, "Page", {
    configurable: true,
    writable: true,
    value(def: Record<string, any>) {
      pageDef = def;
    },
  });

  const mods = loadFreshMpModules();
  if (options?.apiBase !== undefined) {
    mods.config.apiBase = options.apiBase;
  }

  const fullPagePath = path.join(MP_ROOT, relPagePath);
  delete requireCjs.cache[fullPagePath];
  requireCjs(fullPagePath);

  if (!pageDef) {
    throw new Error(`Page definition missing for ${relPagePath}`);
  }
  const captured = pageDef as Record<string, any>;
  const page: Record<string, any> = Object.assign({}, captured, {
    data: structuredClone(captured.data || {}),
    setData(patch: Record<string, unknown>) {
      Object.assign(this.data, patch || {});
    },
  });

  const restore = () => {
    delete requireCjs.cache[fullPagePath];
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

  return {
    ...mods,
    page,
    storage,
    clipboardCopies,
    toasts,
    requestCalls,
    uploadCalls,
    downloadCalls,
    restore,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("P0 MP V7: Heavy-clearance pickup points, procurement document, <¥2,000 BANK edge case, and apiBase fail-fast guard", () => {
  describe("1. V7 heavy-clearance pickup-point filtering & mergeShopDetails", () => {
    it("preserves supportsHeavyClearance in normalizePickupPoints and excludes supportsHeavyClearance=false on TAKE_ALL clearance", () => {
      const { checkoutContext } = loadFreshMpModules();

      const officePoint = {
        id: "pp_office",
        name: "市中心写字楼网点",
        address: "解放路88号",
        supportsHeavyClearance: false,
        enabled: true,
      };
      const heavyWarehouse = {
        id: "pp_heavy_wh",
        name: "萧山重货物流仓",
        address: "空港大道1号",
        supportsHeavyClearance: true,
        enabled: true,
      };

      const normalized = checkoutContext.normalizePickupPoints(
        [officePoint, heavyWarehouse],
        "",
      );
      expect(normalized.list).toHaveLength(2);
      expect(
        normalized.list.find((p: { id: string }) => p.id === "pp_office")
          .supportsHeavyClearance,
      ).toBe(false);
      expect(
        normalized.list.find((p: { id: string }) => p.id === "pp_heavy_wh")
          .supportsHeavyClearance,
      ).toBe(true);

      // Even when shop.pickupPoints returns unfiltered merchant points, TAKE_ALL excludes supportsHeavyClearance=false
      const mergedSaleMode = checkoutContext.mergeShopDetails(
        {
          scene: "CLEARANCE",
          saleMode: "TAKE_ALL",
          shopName: "重货清仓商行",
          rawPoints: [heavyWarehouse],
        },
        {
          shopName: "重货清仓商行",
          pickupPoints: [officePoint, heavyWarehouse],
        },
      );
      expect(mergedSaleMode.rawPoints.map((p: { id: string }) => p.id)).toEqual([
        "pp_heavy_wh",
      ]);
      expect(mergedSaleMode.isTakeAllClearance).toBe(true);

      // Also supports dealMode === "TAKE_ALL" without rawPoints from detail
      const mergedDealMode = checkoutContext.mergeShopDetails(
        {
          scene: "CLEARANCE",
          dealMode: "TAKE_ALL",
          shopName: "重货清仓商行",
        },
        {
          shopName: "重货清仓商行",
          pickupPoints: [officePoint, heavyWarehouse],
        },
      );
      expect(mergedDealMode.rawPoints.map((p: { id: string }) => p.id)).toEqual([
        "pp_heavy_wh",
      ]);
    });

    it("enforces explicit allowedPickupPointIds whitelist and falls back to base.rawPoints if shop.pickupPoints is missing", () => {
      const { checkoutContext } = loadFreshMpModules();
      const ppA = {
        id: "pp_a",
        name: "一号重货仓",
        supportsHeavyClearance: true,
      };
      const ppB = {
        id: "pp_b",
        name: "二号重货仓",
        supportsHeavyClearance: true,
      };
      const ppC = {
        id: "pp_c",
        name: "三号办公点",
        supportsHeavyClearance: false,
      };

      const mergedWithShop = checkoutContext.mergeShopDetails(
        {
          scene: "CLEARANCE",
          saleMode: "PIECE",
          allowedPickupPointIds: ["pp_b"],
          rawPoints: [ppB],
        },
        {
          shopName: "测试清仓仓",
          pickupPoints: [ppA, ppB, ppC],
        },
      );
      expect(mergedWithShop.rawPoints.map((p: { id: string }) => p.id)).toEqual([
        "pp_b",
      ]);

      // Shop points missing -> filters base.rawPoints by allowedPickupPointIds
      const mergedMissingShop = checkoutContext.mergeShopDetails(
        {
          scene: "CLEARANCE",
          allowedPickupPointIds: ["pp_b"],
          rawPoints: [ppA, ppB, ppC],
        },
        null,
      );
      expect(
        mergedMissingShop.rawPoints.map((p: { id: string }) => p.id),
      ).toEqual(["pp_b"]);
    });

    it("keeps empty pickupPoints: [] for restricted clearance lot instead of resurrecting shop.pickupPoints, and preserves wholesale points", async () => {
      const h = createPageHarness("pages/checkout/index.js", {
        apiBase: "https://mock.yifulu.test",
      });
      try {
        const officeOnly = {
          id: "pp_office_1",
          name: "门店写字楼自提点",
          address: "延安路100号",
          supportsHeavyClearance: false,
          enabled: true,
        };
        const heavyPoint = {
          id: "pp_heavy_1",
          name: "钱塘重型设备仓",
          address: "下沙东路99号",
          supportsHeavyClearance: true,
          enabled: true,
        };

        // Case 1: Clearance lot detail returned pickupPoints: [] (no eligible heavy warehouse)
        vi.spyOn(h.api, "request").mockImplementation(async (url: string) => {
          if (url === "/api/catalog/lot_empty_pp") {
            return {
              id: "lot_empty_pp",
              scene: "CLEARANCE",
              saleMode: "TAKE_ALL",
              title: "5吨注塑机整批清仓",
              merchantId: "mer_heavy",
              merchantName: "工业装备清仓处",
              sellerType: "SELF_OPERATED",
              deliveryMethods: ["SHIP", "PICKUP"],
              pickupPoints: [],
            };
          }
          if (url === "/api/shops/mer_heavy") {
            return {
              merchantId: "mer_heavy",
              shopName: "工业装备清仓处",
              sellerType: "SELF_OPERATED",
              pickupAddress: "下沙总仓A区",
              pickupPoints: [officeOnly],
            };
          }
          return {};
        });

        await h.page.loadContext([{ listingId: "lot_empty_pp", quantity: 1 }]);
        expect(h.page.data.pickupPoints).toEqual([]);
        expect(h.page.data.pickupPointId).toBe("");
        expect(h.page.data.pickupPointsRestricted).toBe(true);
        expect(h.page.data.isTakeAllClearance).toBe(true);

        // Case 2: Clearance lot with restricted filtered subset [heavyPoint] must NOT re-add officeOnly from /api/shops
        vi.spyOn(h.api, "request").mockImplementation(async (url: string) => {
          if (url === "/api/catalog/lot_piece_restricted") {
            return {
              id: "lot_piece_restricted",
              scene: "CLEARANCE",
              saleMode: "PIECE",
              title: "清仓机床配件",
              merchantId: "mer_heavy",
              merchantName: "工业装备清仓处",
              sellerType: "SELF_OPERATED",
              deliveryMethods: ["PICKUP"],
              pickupPoints: [heavyPoint],
            };
          }
          if (url === "/api/shops/mer_heavy") {
            return {
              merchantId: "mer_heavy",
              shopName: "工业装备清仓处",
              sellerType: "SELF_OPERATED",
              pickupPoints: [officeOnly, heavyPoint],
            };
          }
          return {};
        });

        await h.page.loadContext([
          { listingId: "lot_piece_restricted", quantity: 2 },
        ]);
        expect(
          h.page.data.pickupPoints.map((p: { id: string }) => p.id),
        ).toEqual(["pp_heavy_1"]);
        expect(h.page.data.pickupPoints[0].supportsHeavyClearance).toBe(true);
        expect(h.page.data.pickupPointId).toBe("pp_heavy_1");

        // Case 3: Wholesale order loads all enabled shop.pickupPoints normally
        vi.spyOn(h.api, "request").mockImplementation(async (url: string) => {
          if (url === "/api/catalog/off_wholesale_1") {
            return {
              id: "off_wholesale_1",
              scene: "WHOLESALE",
              title: "标准包装纸箱",
              merchantId: "mer_heavy",
              merchantName: "工业装备清仓处",
              sellerType: "SELF_OPERATED",
              deliveryMethods: ["SHIP", "PICKUP"],
              pickupPoints: [heavyPoint],
            };
          }
          if (url === "/api/shops/mer_heavy") {
            return {
              merchantId: "mer_heavy",
              shopName: "工业装备清仓处",
              sellerType: "SELF_OPERATED",
              pickupPoints: [officeOnly, heavyPoint],
            };
          }
          return {};
        });

        await h.page.loadContext([
          { listingId: "off_wholesale_1", quantity: 10 },
        ]);
        expect(
          h.page.data.pickupPoints.map((p: { id: string }) => p.id).sort(),
        ).toEqual(["pp_heavy_1", "pp_office_1"]);
      } finally {
        h.restore();
      }

      const checkoutWxml = fs.readFileSync(
        path.join(MP_ROOT, "pages/checkout/index.wxml"),
        "utf8",
      );
      expect(checkoutWxml).toContain("item.supportsHeavyClearance");
      expect(checkoutWxml).toContain("支持重货");
      expect(checkoutWxml).toContain("isTakeAllClearance || pickupPointsRestricted");
      expect(checkoutWxml).not.toContain("&amp;");
    });
  });

  describe("2. Enterprise Purchase Confirmation Document (utils/orderDocument.js & pages/order)", () => {
    it("normalizes full OrderProcurementDocumentResponseDTO and builds complete copy text", () => {
      const { orderDocument } = loadFreshMpModules();

      const rawDto = {
        documentNo: "DOC-ORD_20261215_01",
        antiCounterfeitSha256: "a1b2c3d4e5f6sha256hash",
        orderId: "ord_20261215_01",
        scene: "CLEARANCE",
        orderState: "ACTIVE",
        paymentState: "PAID",
        buyerId: "usr_buyer_ent_88",
        merchantId: "mer_self_01",
        sellerLegalName: "浙江易富路供应链有限公司",
        shopName: "易富路自营清仓仓",
        sellerType: "SELF_OPERATED",
        payeeRefSummary: "57***01",
        taxPromise: {
          supportedInvoiceTypes: ["NORMAL", "SPECIAL"],
          priceTaxInclusive: true,
          freightInvoicable: true,
          issueLeadDays: 7,
        },
        taxPromiseSummary:
          "报价含税 · 支持增值税普票/增值税专票 · 运费可一并开票 · 承诺 7 个工作日内开具",
        lines: [
          {
            lineId: "ln_1",
            listingId: "lot_99",
            title: "二手CNC加工中心整批",
            specAndDisclosureSummary:
              "整批清仓；成色:二手设备；瑕疵披露:主轴有轻微磨损；所在地:杭州萧山",
            quantity: 1,
            unitPriceCents: 1850000,
            priceBasis: "TAKE_ALL",
            lineSubtotalCents: 1850000,
            fulfillmentMode: "COMPANY_WAREHOUSE",
          },
        ],
        goodsCents: 1850000,
        freightCents: 50000,
        totalCents: 1900000,
        refundedCents: 0,
        netPaidCents: 1900000,
        deliveryMethod: "SHIP",
        fulfillmentModesSummary: "COMPANY_WAREHOUSE",
        orderCreatedAt: "2026-12-15T02:00:00Z",
        generatedAt: "2026-12-15T03:30:00Z",
      };

      const doc = orderDocument.normalizeOrderDocument(rawDto, {
        disclosureAckAt: "2026-12-15T01:59:30Z",
      });
      expect(doc.documentNo).toBe("DOC-ORD_20261215_01");
      expect(doc.sceneText).toBe("清仓专区");
      expect(doc.sellerTypeText).toBe("平台自营");
      expect(doc.orderStateText).toBe("履约进行中");
      expect(doc.paymentStateText).toBe("已付款");
      expect(doc.deliveryMethodText).toBe("快递物流配送");
      expect(doc.fulfillmentSummaryText).toBe("商家自有仓直发");
      expect(doc.goodsText).toBe("18500.00");
      expect(doc.freightText).toBe("500.00");
      expect(doc.totalText).toBe("19000.00");
      expect(doc.netPaidText).toBe("19000.00");
      expect(doc.orderCreatedText).toBe("2026-12-15 10:00:00");
      expect(doc.generatedAtText).toBe("2026-12-15 11:30:00");
      expect(doc.disclosureAckAtText).toBe("2026-12-15 09:59:30");
      expect(doc.lines).toHaveLength(1);
      expect(doc.lines[0].priceBasisText).toBe("整批一口价");
      expect(doc.lines[0].lineSubtotalText).toBe("18500.00");

      const copyText = orderDocument.buildOrderDocumentCopyText(doc);
      expect(copyText).toContain("《采购订单确认单》 DOC-ORD_20261215_01");
      expect(copyText).toContain("订单编号：ord_20261215_01");
      expect(copyText).toContain("浙江易富路供应链有限公司");
      expect(copyText).toContain("usr_buyer_ent_88");
      expect(copyText).toContain("支持增值税普票/增值税专票");
      expect(copyText).toContain("二手CNC加工中心整批");
      expect(copyText).toContain("主轴有轻微磨损");
      expect(copyText).toContain("净实付 ¥19000.00");
      expect(copyText).toContain("a1b2c3d4e5f6sha256hash");
    });

    it("handles missing optional fields, freight collect, negotiated freight, and disclosure digest cleanly", () => {
      const { orderDocument } = loadFreshMpModules();

      const collectDoc = orderDocument.normalizeOrderDocument(
        {
          orderId: "ord_collect_1",
          scene: "WHOLESALE",
          orderState: "AWAITING_FREIGHT_QUOTE",
          paymentState: "UNPAID",
          buyerId: "usr_b2",
          sellerLegalName: "杭州包装厂",
          sellerType: "FACTORY",
          taxPromise: {
            supportedInvoiceTypes: ["NORMAL"],
            priceTaxInclusive: false,
            freightInvoicable: false,
            issueLeadDays: 5,
          },
          goodsCents: 30000,
          freightCents: 0,
          totalCents: 30000,
          deliveryMethod: "SHIP",
          disclosureAckDigest: "disc_digest_999",
        },
        {
          freightMode: "NEGOTIATED_FREIGHT",
          freightNote: "需叉车卸货",
        },
      );
      expect(collectDoc.documentNo).toBe("DOC-ORD_COLLECT_1");
      expect(collectDoc.taxPromiseSummary).toContain("报价不含税");
      expect(collectDoc.taxPromiseSummary).toContain("增值税普票");
      expect(collectDoc.freightSummaryText).toContain("大宗协商运费");
      expect(collectDoc.freightSummaryText).toContain("需叉车卸货");
      expect(collectDoc.disclosureAckDigest).toBe("disc_digest_999");
      expect(collectDoc.lines).toEqual([]);

      const freightCollectDoc = orderDocument.normalizeOrderDocument({
        documentNo: "DOC-FC-1",
        orderId: "ord_fc_1",
        scene: "WHOLESALE",
        orderState: "PENDING_PAYMENT",
        paymentState: "UNPAID",
        buyerId: "usr_b3",
        sellerLegalName: "义乌五金厂",
        goodsCents: 12000,
        freightCents: 0,
        totalCents: 12000,
        freightSettlement: "COLLECT_ON_DELIVERY",
        deliveryMethod: "SHIP",
      });
      expect(freightCollectDoc.freightSummaryText).toContain("专线运费到付");
      const text = orderDocument.buildOrderDocumentCopyText(freightCollectDoc);
      expect(text).toContain("专线运费到付");
      expect(text).toContain("（暂无商品明细）");
    });

    it("opens procurement document drawer on pages/order, handles errors, and copies summary via wx.setClipboardData", async () => {
      const h = createPageHarness("pages/order/index.js", {
        apiBase: "https://mock.yifulu.test",
      });
      try {
        h.page.onLoad({ id: "ord_doc_ui_1" });
        h.page.setData({
          order: {
            id: "ord_doc_ui_1",
            scene: "WHOLESALE",
            state: "ACTIVE",
            paymentState: "PAID",
            freightMode: "FREIGHT_COLLECT",
            disclosureAckAt: "2026-12-15T04:00:00Z",
          },
        });

        const reqSpy = vi
          .spyOn(h.api, "request")
          .mockResolvedValueOnce({
            documentNo: "DOC-ORD_DOC_UI_1",
            antiCounterfeitSha256: "sha256_ui_test_hash",
            orderId: "ord_doc_ui_1",
            scene: "WHOLESALE",
            orderState: "ACTIVE",
            paymentState: "PAID",
            buyerId: "usr_v7_buyer",
            merchantId: "mer_1",
            sellerLegalName: "测试自营有限公司",
            shopName: "测试自营旗舰店",
            sellerType: "SELF_OPERATED",
            payeeRefSummary: "57***01",
            taxPromiseSummary: "报价含税 · 支持增值税普票/专票",
            lines: [
              {
                lineId: "l1",
                listingId: "off_1",
                title: "工业紧固件",
                specAndDisclosureSummary: "货号:GJ-10；规格:M8",
                quantity: 20,
                unitPriceCents: 500,
                priceBasis: "TIERED",
                lineSubtotalCents: 10000,
                fulfillmentMode: "COMPANY_WAREHOUSE",
              },
            ],
            goodsCents: 10000,
            freightCents: 0,
            totalCents: 10000,
            refundedCents: 0,
            netPaidCents: 10000,
            deliveryMethod: "SHIP",
            fulfillmentModesSummary: "COMPANY_WAREHOUSE",
            orderCreatedAt: "2026-12-15T04:00:00Z",
            generatedAt: "2026-12-15T05:00:00Z",
          })
          .mockRejectedValueOnce(new Error("确认单服务暂不可用"));

        await h.page.openOrderDocument();
        expect(reqSpy).toHaveBeenCalledWith(
          "/api/orders/ord_doc_ui_1/document",
          "GET",
        );
        expect(h.page.data.orderDocOpen).toBe(true);
        expect(h.page.data.orderDocLoading).toBe(false);
        expect(h.page.data.orderDocError).toBe("");
        expect(h.page.data.orderDoc.documentNo).toBe("DOC-ORD_DOC_UI_1");
        expect(h.page.data.orderDoc.freightSummaryText).toContain("专线运费到付");

        h.page.copyOrderDocumentSummary();
        expect(h.clipboardCopies).toHaveLength(1);
        expect(h.clipboardCopies[0]).toContain("DOC-ORD_DOC_UI_1");
        expect(h.clipboardCopies[0]).toContain("工业紧固件");
        expect(h.clipboardCopies[0]).toContain("sha256_ui_test_hash");
        expect(h.toasts.some((t) => t.title === "采购确认单摘要已复制")).toBe(
          true,
        );

        h.page.closeOrderDocument();
        expect(h.page.data.orderDocOpen).toBe(false);

        // Second open fails -> renders orderDocError inside drawer cleanly
        await h.page.openOrderDocument();
        expect(h.page.data.orderDocOpen).toBe(true);
        expect(h.page.data.orderDoc).toBeNull();
        expect(h.page.data.orderDocError).toBe("确认单服务暂不可用");
      } finally {
        h.page.clearExpiryTimer();
        h.restore();
      }

      const orderWxml = fs.readFileSync(
        path.join(MP_ROOT, "pages/order/index.wxml"),
        "utf8",
      );
      expect(orderWxml).toContain("采购确认单");
      expect(orderWxml).toContain("复制确认单摘要");
      expect(orderWxml).toContain("orderDoc.antiCounterfeitSha256");
      expect(orderWxml).not.toContain("&amp;");
    });
  });

  describe("3. #703 ¥2,000 mobile BANK floor vs existing BANK payment edge case", () => {
    it("blocks new BANK transfer on < ¥2,000 order without existing BANK payment", async () => {
      const h = createPageHarness("pages/order/index.js", {
        apiBase: "https://mock.yifulu.test",
      });
      try {
        h.page.onLoad({ id: "ord_under_2k_new" });
        vi.spyOn(h.api, "all").mockResolvedValue([]);
        vi.spyOn(h.api, "request").mockImplementation(async (url: string) => {
          if (url === "/api/resources/orders/ord_under_2k_new") {
            return {
              id: "ord_under_2k_new",
              merchantId: "m_self",
              sellerType: "SELF_OPERATED",
              state: "PENDING_PAYMENT",
              paymentState: "UNPAID",
              goodsCents: 150000,
              freightCents: 0,
              totalCents: 150000,
              delivery: { method: "SHIP", receiver: "张", phone: "13800000000", address: "杭州" },
              lines: [],
            };
          }
          if (url === "/api/health") {
            return { bankTransfer: true, wechatPayments: true };
          }
          if (url === "/api/shops/m_self") {
            return { sellerType: "SELF_OPERATED" };
          }
          return {};
        });

        await h.page.load();
        expect(h.page.data.bank).toBe(false);
        expect(h.page.data.bankPayee).toBeNull();

        const pickSpy = vi.spyOn(h.api, "pickImage");
        const cmdSpy = vi.spyOn(h.api, "command");
        await h.page.voucher();
        expect(h.page.data.error).toBe(
          "¥2,000 以下订单请使用微信支付，暂不支持对公转账",
        );
        expect(pickSpy).not.toHaveBeenCalled();
        expect(cmdSpy).not.toHaveBeenCalled();
      } finally {
        h.page.clearExpiryTimer();
        h.restore();
      }
    });

    it("preserves bank=true, bankPayee, and voucher upload on < ¥2,000 order that ALREADY has payment.channel === BANK", async () => {
      const h = createPageHarness("pages/order/index.js", {
        apiBase: "https://mock.yifulu.test",
      });
      try {
        h.page.onLoad({ id: "ord_under_2k_bank" });
        vi.spyOn(h.api, "all").mockImplementation(async (view: string) => {
          if (view === "payments") {
            return [
              {
                id: "pay_bank_pc_1",
                orderId: "ord_under_2k_bank",
                channel: "BANK",
                state: "PENDING",
              },
            ];
          }
          if (view === "vouchers") {
            return [
              {
                id: "voc_old_1",
                paymentId: "pay_bank_pc_1",
                state: "REJECTED",
                bankReference: "REJECT: 回单模糊请重传",
                submittedAt: "2026-12-15T01:00:00Z",
              },
            ];
          }
          return [];
        });
        vi.spyOn(h.api, "request").mockImplementation(async (url: string) => {
          if (url === "/api/resources/orders/ord_under_2k_bank") {
            return {
              id: "ord_under_2k_bank",
              merchantId: "m_self",
              sellerType: "SELF_OPERATED",
              state: "PENDING_PAYMENT",
              paymentState: "UNPAID",
              goodsCents: 150000,
              freightCents: 0,
              totalCents: 150000,
              delivery: { method: "SHIP", receiver: "李", phone: "13900000000", address: "宁波" },
              lines: [],
            };
          }
          if (url === "/api/health") {
            return { bankTransfer: true, wechatPayments: true, liveMode: false };
          }
          if (url === "/api/shops/m_self") {
            return { sellerType: "SELF_OPERATED" };
          }
          return {};
        });

        await h.page.load();
        expect(h.page.data.bank).toBe(true);
        expect(h.page.data.bankPayee).not.toBeNull();
        expect(h.page.data.payment.channel).toBe("BANK");

        vi.spyOn(h.api, "pickImage").mockResolvedValueOnce({
          mediaType: "image/png",
          tempFilePath: "wxfile://tmp/voucher.png",
        });
        vi.spyOn(h.api, "upload").mockResolvedValueOnce({
          id: "ev_voc_new_1",
        });
        const cmdSpy = vi
          .spyOn(h.api, "command")
          .mockResolvedValueOnce({ ok: true });

        h.page.setData({ payerNote: "浙江测试有限公司 对公回单" });
        await h.page.voucher();
        expect(h.page.data.error).toBe("");
        expect(cmdSpy).toHaveBeenCalledWith("payment.voucher", {
          paymentId: "pay_bank_pc_1",
          evidenceIds: ["ev_voc_new_1"],
          payerNote: "浙江测试有限公司 对公回单",
        });
      } finally {
        h.page.clearExpiryTimer();
        h.restore();
      }

      const orderWxml = fs.readFileSync(
        path.join(MP_ROOT, "pages/order/index.wxml"),
        "utf8",
      );
      expect(orderWxml).toContain(
        "order.totalCents >= 200000 || (payment && payment.channel === 'BANK')",
      );
    });
  });

  describe("4. Placeholder config.apiBase fail-fast guard (utils/api.js)", () => {
    it("immediately rejects with API_BASE_UNCONFIGURED without issuing wx.request / wx.uploadFile / wx.downloadFile when config.apiBase contains REPLACE_WITH_YOUR_API_DOMAIN", async () => {
      const h = createPageHarness("pages/order/index.js");
      try {
        expect(h.config.apiBase).toContain("REPLACE_WITH_YOUR_API_DOMAIN");

        await expect(h.api.request("/api/health")).rejects.toMatchObject({
          code: "API_BASE_UNCONFIGURED",
          message:
            "小程序尚未配置正式后端 HTTPS 域名（config.js 仍为占位符），请先配置合法域名后再使用",
        });
        await expect(
          h.api.orderDocument("ord_1"),
        ).rejects.toMatchObject({
          code: "API_BASE_UNCONFIGURED",
        });
        await expect(
          h.api.uploadMultipart("wxfile://tmp/a.png", "PAYMENT"),
        ).rejects.toMatchObject({
          code: "API_BASE_UNCONFIGURED",
        });
        await expect(
          h.api.openEvidencePdf("ev_pdf_1"),
        ).rejects.toMatchObject({
          code: "API_BASE_UNCONFIGURED",
        });

        expect(h.requestCalls).toHaveLength(0);
        expect(h.uploadCalls).toHaveLength(0);
        expect(h.downloadCalls).toHaveLength(0);
      } finally {
        h.restore();
      }
    });

    it("issues wx.request normally once config.apiBase is configured to a real domain", async () => {
      const h = createPageHarness("pages/order/index.js", {
        apiBase: "https://api.yifulu.example",
        wxOverrides: {
          request(opts: Record<string, any>) {
            opts.success?.({
              statusCode: 200,
              data: { data: { status: "UP" } },
            });
          },
        },
      });
      try {
        const health = await h.api.request("/api/health");
        expect(health).toEqual({ status: "UP" });
      } finally {
        h.restore();
      }
    });
  });
});
