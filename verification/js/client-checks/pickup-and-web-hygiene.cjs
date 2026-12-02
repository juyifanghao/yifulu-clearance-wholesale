/* 客户端契约检查分组：C027–C031 */
async function registerChecks(ctx) {
  const {
    test, assert, fs, path, vm, root, mini, webSrcRoot,
    assertWebErrorMapping, listWebDirFiles, readWebBundle,
    loadModule, mockApi, createScopedTimers, createMiniResolver, mockPage,
  } = ctx;
  await test("C027", "管理端源码命令调用均在真实路由表中注册", () => {
    const registry = JSON.parse(
      fs.readFileSync(path.join(root, "docs/api/command-registry.json"), "utf8"),
    );
    const walk = (dir) =>
      fs
        .readdirSync(dir, { withFileTypes: true })
        .flatMap((entry) =>
          entry.isDirectory()
            ? walk(path.join(dir, entry.name))
            : [path.join(dir, entry.name)],
        );
    for (const file of walk(path.join(root, "clients/admin-web/src")).filter(
      (value) => /\.[jt]sx?$/.test(value) && !value.includes("generated"),
    )) {
      const s = fs.readFileSync(file, "utf8");
      for (const m of s.matchAll(
        /(?:runCommand|command)(?:<[^>]+>)?\(\s*"([a-z]+\.[a-zA-Z]+)"/g,
      )) {
        assert(registry[m[1]], "unknown admin-web command " + m[1]);
      }
    }
  });
  await test(
    "C028",
    "管理端非Mock源码不含硬编码身份品牌、固定12角标或假成功提示",
    () => {
      const walk = (dir) =>
        fs
          .readdirSync(dir, { withFileTypes: true })
          .flatMap((entry) =>
            entry.isDirectory()
              ? walk(path.join(dir, entry.name))
              : [path.join(dir, entry.name)],
          );
      const targets = [
        path.join(root, "clients/admin-web/index.html"),
        ...walk(path.join(root, "clients/admin-web/src")).filter(
          (value) => /\.[jt]sx?$/.test(value) && !value.endsWith("mock.ts"),
        ),
      ];
      const forbidden = [
        "集采云",
        "江西华盛五金有限公司",
        "张经理",
        "审核通过，已通知商家",
        "店铺资料已保存",
        "售后详情已打开",
        "库存编辑器已打开",
        "价格编辑器已打开",
        "已打开发货面板",
        "<em>12</em>",
        '<span className="menu-count">12</span>',
      ];
      for (const file of targets) {
        const content = fs.readFileSync(file, "utf8");
        for (const token of forbidden) {
          assert(
            !content.includes(token),
            `forbidden hardcoded/fake token "${token}" in ${path.relative(root, file)}`,
          );
        }
      }
    },
  );
  await test(
    "C029",
    "结算页支持多门店自提选择与切换重算预览，且无网点旧店铺保持地址回退兼容",
    async () => {
      const checkoutJson = JSON.parse(
        fs.readFileSync(path.join(mini, "pages/checkout/index.json"), "utf8"),
      );
      assert.equal(
        checkoutJson.usingComponents &&
          checkoutJson.usingComponents["seller-badge"],
        "/components/seller-badge/index",
      );
      const checkoutWxml = fs.readFileSync(
        path.join(mini, "pages/checkout/index.wxml"),
        "utf8",
      );
      assert(checkoutWxml.includes("<seller-badge"));
      assert(checkoutWxml.includes("method === 'SHIP'"));
      assert(checkoutWxml.includes("selectPickupPoint"));

      const stores = [
        {
          id: "pp_1",
          merchantId: "mer_self",
          name: "一号总店",
          address: "杭州市上城区解放路1号",
          contactPhone: "0571-88000001",
          businessHours: "08:00-20:00",
        },
        {
          id: "pp_2",
          merchantId: "mer_self",
          name: "城东直营店",
          address: "杭州市上城区九堡88号",
          contactPhone: "0571-88000002",
          businessHours: "08:30-19:30",
        },
        {
          id: "pp_3",
          merchantId: "mer_self",
          name: "高新直营店",
          address: "杭州市滨江区江南大道66号",
          contactPhone: "0571-88000003",
          businessHours: "09:00-21:00",
        },
      ];
      const previewCalls = [];
      const multiStorePage = mockPage("checkout", {
        request: async (url) => {
          if (url.startsWith("/api/catalog/")) {
            return {
              id: "off_self_1",
              scene: "WHOLESALE",
              merchantId: "mer_self",
              merchantName: "易富路自营供应链",
              sellerType: "SELF_OPERATED",
              title: "商用收银纸",
              unit: "箱",
              deliveryMethods: ["SHIP", "PICKUP"],
              pickupPoints: stores,
            };
          }
          return {
            merchantId: "mer_self",
            sellerType: "SELF_OPERATED",
            shopName: "易富路自营供应链",
            pickupAddress: "总仓地址",
            servicePhone: "400-800-8888",
            pickupPoints: stores,
          };
        },
        command: async (name, body) => {
          previewCalls.push([name, JSON.parse(JSON.stringify(body))]);
          const hit =
            stores.find((s) => s.id === body.pickupPointId) || null;
          return {
            id: "quote_" + previewCalls.length,
            goodsCents: 12000,
            freightCents: body.delivery.method === "PICKUP" ? 0 : 800,
            totalCents: body.delivery.method === "PICKUP" ? 12000 : 12800,
            expiresAt: "2027-02-01T12:00:00Z",
            delivery: hit
              ? {
                  method: "PICKUP",
                  receiver: body.delivery.receiver,
                  phone: body.delivery.phone,
                  address: hit.address,
                  pickupPointId: hit.id,
                  pickupPointName: hit.name,
                  pickupPointPhone: hit.contactPhone,
                  pickupPointHours: hit.businessHours,
                }
              : body.delivery,
            lines: [
              {
                lineId: "off_self_1",
                title: "商用收银纸",
                quantity: 2,
                goodsCents: 12000,
              },
            ],
            pricingBreakdown: [],
          };
        },
      });
      multiStorePage._storage.set("market.checkout.selections", [
        { listingId: "off_self_1", quantity: 2, quotationId: "" },
      ]);
      multiStorePage.onLoad();
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(multiStorePage.data.shopMeta.sellerType, "SELF_OPERATED");
      assert.equal(multiStorePage.data.pickupPoints.length, 3);
      assert.equal(multiStorePage.data.pickupPointId, "pp_1");

      multiStorePage.pickMethod({
        currentTarget: { dataset: { method: "PICKUP" } },
      });
      multiStorePage.setData({ receiver: "周店长", phone: "13800002222" });
      await multiStorePage.preview();
      assert.equal(previewCalls.length, 1);
      assert.equal(previewCalls[0][1].pickupPointId, "pp_1");
      assert.equal(previewCalls[0][1].delivery.pickupPointId, "pp_1");
      assert.equal(previewCalls[0][1].delivery.address, "");
      assert.equal(
        multiStorePage.data.quote.delivery.pickupPointName,
        "一号总店",
      );

      // 切换到二号门店自动重算预览
      await multiStorePage.selectPickupPoint({
        currentTarget: { dataset: { id: "pp_2" } },
      });
      assert.equal(multiStorePage.data.pickupPointId, "pp_2");
      assert.equal(previewCalls.length, 2);
      assert.equal(previewCalls[1][1].pickupPointId, "pp_2");
      assert.equal(previewCalls[1][1].delivery.pickupPointId, "pp_2");
      assert.equal(previewCalls[1][1].delivery.address, "");
      assert.equal(
        multiStorePage.data.quote.delivery.pickupPointName,
        "城东直营店",
      );

      // 切回快递物流时不携带 pickupPointId
      multiStorePage.pickMethod({
        currentTarget: { dataset: { method: "SHIP" } },
      });
      multiStorePage.setData({ address: "杭州市西湖区文三路100号" });
      await multiStorePage.preview();
      assert.equal(previewCalls.length, 3);
      assert.equal(previewCalls[2][1].pickupPointId, undefined);
      assert.equal(previewCalls[2][1].delivery.pickupPointId, undefined);
      assert.equal(
        previewCalls[2][1].delivery.address,
        "杭州市西湖区文三路100号",
      );

      // 回退兼容：pickupPoints 为空时使用旧版 Storefront.pickupAddress 或默认文案
      const legacyCalls = [];
      const legacyPage = mockPage("checkout", {
        request: async (url) =>
          url.startsWith("/api/catalog/")
            ? {
                id: "off_legacy",
                scene: "WHOLESALE",
                merchantId: "mer_legacy",
                merchantName: "传统五金行",
                sellerType: "MERCHANT",
                title: "螺丝批套装",
                unit: "套",
                deliveryMethods: ["PICKUP"],
                pickupPoints: [],
              }
            : {
                merchantId: "mer_legacy",
                sellerType: "MERCHANT",
                shopName: "传统五金行",
                pickupAddress: "",
                pickupPoints: [],
              },
        command: async (name, body) => {
          legacyCalls.push([name, JSON.parse(JSON.stringify(body))]);
          return {
            id: "quote_legacy",
            goodsCents: 6000,
            freightCents: 0,
            totalCents: 6000,
            expiresAt: "2027-02-01T12:00:00Z",
            lines: [],
            pricingBreakdown: [],
          };
        },
      });
      legacyPage._storage.set("market.checkout.selections", [
        { listingId: "off_legacy", quantity: 1, quotationId: "" },
      ]);
      legacyPage.onLoad();
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(legacyPage.data.method, "PICKUP");
      assert.equal(legacyPage.data.pickupPoints.length, 0);
      legacyPage.setData({ receiver: "赵采购", phone: "13600003333" });
      await legacyPage.preview();
      assert.equal(legacyCalls[0][1].pickupPointId, undefined);
      assert.equal(legacyCalls[0][1].delivery.method, "PICKUP");
      assert.equal(legacyCalls[0][1].delivery.address, "到店自提");
    },
  );
  await test(
    "C030",
    "店铺页与详情页展示可自提门店列表，纯快递商品不误标自提网点",
    async () => {
      const shopWxml = fs.readFileSync(
        path.join(mini, "pages/shop/index.wxml"),
        "utf8",
      );
      const detailWxml = fs.readFileSync(
        path.join(mini, "pages/detail/index.wxml"),
        "utf8",
      );
      assert(shopWxml.includes("可自提门店（{{pickupPoints.length}}家）"));
      assert(detailWxml.includes("可自提门店（{{pickupPoints.length}}家）"));

      const samplePoints = [
        {
          id: "pp_a",
          name: "一号总店",
          address: "解放路1号",
          contactPhone: "0571-1111",
          businessHours: "08:00-20:00",
        },
        {
          id: "pp_b",
          name: "城东直营店",
          address: "九堡88号",
          contactPhone: "0571-2222",
          businessHours: "09:00-19:00",
        },
      ];
      const shopPage = mockPage("shop", {
        request: async (url) => {
          if (url === "/api/shops/mer_s") {
            return {
              merchantId: "mer_s",
              sellerType: "SELF_OPERATED",
              shopName: "易富路自营店",
              categories: ["GENERAL"],
              pickupPoints: samplePoints,
            };
          }
          if (url === "/api/categories") {
            return [{ code: "GENERAL", name: "日用百货" }];
          }
          return { items: [], nextCursor: "" };
        },
      });
      shopPage.onLoad({ merchantId: "mer_s" });
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(shopPage.data.pickupPoints.length, 2);
      assert.equal(shopPage.data.pickupPoints[1].name, "城东直营店");

      const detailPage = mockPage("detail", {
        request: async (url) => {
          if (url === "/api/categories") return [];
          if (url.endsWith("off_pickup")) {
            return {
              id: "off_pickup",
              scene: "WHOLESALE",
              merchantId: "mer_s",
              merchantName: "易富路自营店",
              sellerType: "SELF_OPERATED",
              title: "商用清洁桶",
              unit: "只",
              minOrderQty: 2,
              purchaseStep: 2,
              priceCents: 2000,
              tiers: [{ threshold: 1, unitPriceCents: 2000 }],
              available: 20,
              availability: "AVAILABLE",
              deliveryMethods: ["SHIP", "PICKUP"],
              deliveryFeeCents: 500,
              pickupPoints: samplePoints,
            };
          }
          return {
            id: "off_ship_only",
            scene: "WHOLESALE",
            merchantId: "mer_s",
            merchantName: "易富路自营店",
            sellerType: "SELF_OPERATED",
            title: "大件直发货架",
            unit: "组",
            minOrderQty: 1,
            purchaseStep: 1,
            priceCents: 50000,
            tiers: [{ threshold: 1, unitPriceCents: 50000 }],
            available: 5,
            availability: "AVAILABLE",
            deliveryMethods: ["SHIP"],
            deliveryFeeCents: 5000,
            pickupPoints: samplePoints,
          };
        },
      });
      detailPage.onLoad({ id: "off_pickup" });
      await detailPage.load("off_pickup");
      assert.equal(detailPage.data.pickupPoints.length, 2);

      // 负向：仅支持快递物流的商品不展示可自提门店，避免误导买家
      await detailPage.load("off_ship_only");
      assert.equal(detailPage.data.pickupPoints.length, 0);
    },
  );
  await test(
    "C031",
    "订单详情与列表展示门店自提网点快照、兼容无网点回退、保留模拟支付并映射自提错误码",
    async () => {
      const m = mockApi();
      for (const [code, keyword] of [
        ["PICKUP_POINT_REQUIRED", "自提门店"],
        ["PICKUP_POINT_DISABLED", "暂停"],
        ["INVALID_PICKUP_POINT", "自提门店"],
      ]) {
        const err = m.errors.fromResponse(422, {
          code,
          requestId: "req-" + code,
        });
        assert(
          err.message.includes(keyword),
          "expected keyword " + keyword + " for " + code + ", got " + err.message,
        );
        assert.equal(err.ref, code + " · req-" + code);
      }

      const steps = [];
      let paid = false;
      let frozenPickupUnits = 1;
      const orderPage = mockPage("order", {
        command: async (name, body) => {
          steps.push(["cmd", name, body]);
          return { id: "pay_pickup_1", channel: "WECHAT", state: "PENDING" };
        },
        request: async (url, method, body) => {
          steps.push(["req", method || "GET", url, body || null]);
          if (url === "/api/health") {
            return {
              wechatPayments: false,
              wechatPaySimulator: true,
              wechatPayMode: "SIMULATOR",
              bankTransfer: false,
            };
          }
          if (url === "/api/wechat/simulator/pay") {
            paid = true;
            return {};
          }
          if (url.startsWith("/api/pickup-code/")) {
            return { code: "886622" };
          }
          return {
            id: "ord_pickup_1",
            scene: "WHOLESALE",
            state: paid ? "ACTIVE" : "PENDING_PAYMENT",
            paymentState: paid ? "PAID" : "UNPAID",
            goodsCents: 6000,
            freightCents: 0,
            totalCents: 6000,
            refundBudget: { frozenByShipment: { ship_p1: { l_1: frozenPickupUnits } } },
            lines: [
              {
                lineId: "l_1",
                title: "自营商用纸巾",
                quantity: 2,
                goodsCents: 6000,
              },
            ],
            delivery: {
              method: "PICKUP",
              receiver: "陈店长",
              phone: "13700008888",
              address: "杭州市上城区九堡88号",
              pickupPointId: "pp_2",
              pickupPointName: "城东直营店",
              pickupPointPhone: "0571-88000002",
              pickupPointHours: "08:30-19:30",
            },
          };
        },
        all: async (kind) =>
          kind === "shipments" && paid
            ? [
                {
                  id: "ship_p1",
                  orderId: "ord_pickup_1",
                  quantities: { l_1: 2 },
                  received: {},
                  method: "PICKUP",
                  state: "READY",
                  pickupLocation: "城东直营店 · 杭州市上城区九堡88号",
                  pickupExpiresAt: "2027-02-05T18:00:00Z",
                },
              ]
            : [],
      });
      orderPage.onLoad({ id: "ord_pickup_1" });
      await orderPage.load();
      assert.equal(orderPage.data.order.isPickup, true);
      assert.equal(orderPage.data.order.deliveryBadge, "门店自提");
      assert.equal(orderPage.data.order.pickupPointName, "城东直营店");
      assert.equal(orderPage.data.order.pickupAddress, "杭州市上城区九堡88号");
      assert.equal(orderPage.data.order.pickupPointPhone, "0571-88000002");
      assert.equal(orderPage.data.order.pickupPointHours, "08:30-19:30");

      await orderPage.simulatePay();
      assert.equal(orderPage.data.order.paymentState, "PAID");
      assert.equal(orderPage.data.shipments.length, 1);
      assert.equal(orderPage.data.shipments[0].methodText, "门店自提");
      assert.equal(orderPage.data.shipments[0].stateText, "已备妥待自提");
      assert.equal(orderPage.data.shipments[0].pickupQty, 1);
      await orderPage.code({ currentTarget: { dataset: { id: "ship_p1" } } });
      assert.equal(orderPage.data.pickup, "886622");
      frozenPickupUnits = 2;
      await orderPage.load();
      assert.equal(orderPage.data.shipments[0].pickupQty, 0);
      await orderPage.code({ currentTarget: { dataset: { id: "ship_p1" } } });
      assert.equal(orderPage.data.pickup, "");
      assert.equal(steps.filter(step => step[2] === "/api/pickup-code/ship_p1").length, 1);

      // 无 pickupPointName 的历史/回退自提单回退展示 delivery.address，且订单列表同步展示门店自提徽标
      const fallbackOrderPage = mockPage("order", {
        request: async (url) =>
          url === "/api/health"
            ? { wechatPayments: false, wechatPaySimulator: false, bankTransfer: false }
            : {
                id: "ord_pickup_legacy",
                state: "ACTIVE",
                paymentState: "PAID",
                totalCents: 3000,
                lines: [],
                delivery: {
                  method: "PICKUP",
                  receiver: "林经理",
                  phone: "13500009999",
                  address: "老街仓库自提处",
                },
              },
        all: async () => [],
      });
      fallbackOrderPage.onLoad({ id: "ord_pickup_legacy" });
      await fallbackOrderPage.load();
      assert.equal(fallbackOrderPage.data.order.isPickup, true);
      assert.equal(fallbackOrderPage.data.order.deliveryBadge, "门店自提");
      assert.equal(fallbackOrderPage.data.order.pickupPointName, "");
      assert.equal(fallbackOrderPage.data.order.pickupAddress, "老街仓库自提处");

      const ordersListPage = mockPage("orders", {
        request: async () => ({
          items: [
            {
              id: "ord_pickup_1",
              scene: "WHOLESALE",
              state: "ACTIVE",
              paymentState: "PAID",
              goodsCents: 6000,
              freightCents: 0,
              totalCents: 6000,
              delivery: {
                method: "PICKUP",
                receiver: "陈店长",
                phone: "13700008888",
                address: "杭州市上城区九堡88号",
                pickupPointName: "城东直营店",
              },
              lines: [{ lineId: "l_1", title: "自营商用纸巾", quantity: 2, goodsCents: 6000 }],
            },
          ],
          nextCursor: "",
        }),
      });
      await ordersListPage.load(false);
      assert.equal(ordersListPage.data.items[0].isPickup, true);
      assert.equal(ordersListPage.data.items[0].deliveryText, "门店自提");
      assert.equal(
        ordersListPage.data.items[0].pickupPointSummary,
        "城东直营店 · 杭州市上城区九堡88号",
      );
    },
  );
}

module.exports = { registerChecks };
