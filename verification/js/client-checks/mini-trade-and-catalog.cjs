/* 客户端契约检查分组：C019–C026 */
async function registerChecks(ctx) {
  const {
    test, assert, fs, path, vm, root, mini, webSrcRoot,
    assertWebErrorMapping, listWebDirFiles, readWebBundle,
    loadModule, mockApi, createScopedTimers, createMiniResolver, mockPage,
  } = ctx;
  await test(
    "C019",
    "订单页在模拟微信通道启用时走预支付+模拟触发并刷新，绝不调wx.requestPayment",
    async () => {
      const steps = [];
      let paymentCalled = false;
      const api = {
        command: async (name, body) => {
          steps.push(["cmd", name, body]);
          return { id: "pay_1", channel: "WECHAT", state: "PENDING" };
        },
        request: async (url, method, body) => {
          steps.push(["req", method || "GET", url, body || null]);
          if (url === "/api/health")
            return {
              wechatPayments: false,
              wechatPaySimulator: true,
              wechatPayMode: "SIMULATOR",
              bankTransfer: false,
            };
          if (url.startsWith("/api/resources/orders/"))
            return {
              id: "ord_1",
              state: steps.some((x) => x[2] === "/api/wechat/simulator/pay")
                ? "ACTIVE"
                : "PENDING_PAYMENT",
              paymentState: steps.some(
                (x) => x[2] === "/api/wechat/simulator/pay",
              )
                ? "PAID"
                : "UNPAID",
              totalCents: 3000,
              lines: [{ lineId: "l1", title: "测试商品", quantity: 1, goodsCents: 3000 }],
              delivery: { receiver: "甲", phone: "13800000000", address: "测试" },
            };
          return {};
        },
        all: async () => [],
      };
      const page = mockPage("order", api, {
        requestPayment: () => {
          paymentCalled = true;
        },
      });
      page.onLoad({ id: "ord_1" });
      await page.load();
      assert.equal(page.data.simulator, true);
      assert.equal(page.data.wechat, false);
      steps.length = 0;
      await page.simulatePay();
      assert.equal(paymentCalled, false);
      assert.equal(page.data.error, "");
      assert.equal(page.data.order.paymentState, "PAID");
      assert.deepEqual(
        steps.slice(0, 3).map((x) => x[1] + ":" + x[2]),
        [
          "payment.create:[object Object]",
          "POST:/api/wechat/prepay",
          "POST:/api/wechat/simulator/pay",
        ],
      );
      assert.deepEqual(steps[2][3], { paymentId: "pay_1", outcome: "SUCCESS" });
    },
  );
  await test(
    "C020",
    "订单页在模拟微信通道关闭时保持原行为且WXML明确标注演示不扣款",
    async () => {
      let called = false;
      const page = mockPage("order", {
        command: async () => {
          called = true;
        },
        request: async (url) =>
          url === "/api/health"
            ? {
                wechatPayments: true,
                wechatPaySimulator: false,
                wechatPayMode: "WECHAT_V3",
                bankTransfer: false,
              }
            : {
                id: "ord_2",
                state: "PENDING_PAYMENT",
                paymentState: "UNPAID",
                totalCents: 1000,
                lines: [],
                delivery: { receiver: "乙", phone: "13800000000", address: "测试" },
              },
        all: async () => [],
      });
      page.onLoad({ id: "ord_2" });
      await page.load();
      assert.equal(page.data.simulator, false);
      assert.equal(page.data.wechat, true);
      await page.simulatePay();
      assert.equal(called, false);
      assert.equal(page.data.error, "模拟微信支付未启用");
      const wxml = fs.readFileSync(
        path.join(mini, "pages/order/index.wxml"),
        "utf8",
      );
      assert(wxml.includes("模拟微信支付（演示，不扣款）"));
      assert(wxml.includes("bindtap=\"simulatePay\""));
    },
  );
  await test(
    "C021",
    "进货车绑定listingId改删并直接使用merchantGroups按店铺结算（含不可结算拦截）",
    async () => {
      const cartWxml = fs.readFileSync(
        path.join(mini, "pages/cart/index.wxml"),
        "utf8",
      );
      assert(!cartWxml.includes("offerId"), "cart wxml must not bind offerId");
      assert(cartWxml.includes("item.listingId"), "cart wxml must bind item.listingId");

      const requestedPaths = [];
      const commandCalls = [];
      let currentVersion = 2;
      const sampleCart = () => ({
        id: "buyer_1",
        version: currentVersion,
        ownerId: "buyer_1",
        items: [
          { listingId: "off_a", merchantId: "mer_a", quantity: 10, seenVersion: 0, selected: true },
          { listingId: "off_b", merchantId: "mer_b", quantity: 5, seenVersion: 0, selected: true },
        ],
        merchantGroups: [
          {
            merchantId: "mer_a",
            merchantName: "甲店",
            merchantActive: true,
            selectedCount: 1,
            selectedGoodsCents: 30000,
            canCheckout: true,
            mixedProgress: [],
            lines: [
              {
                listingId: "off_a",
                merchantId: "mer_a",
                title: "500ml纸杯",
                specs: { 容量: "500ml" },
                unit: "箱",
                quantity: 10,
                selected: true,
                minOrderQty: 10,
                purchaseStep: 5,
                available: 50,
                unitPriceCents: 3000,
                lineSubtotalCents: 30000,
                statusCode: "OK",
              },
            ],
          },
          {
            merchantId: "mer_b",
            merchantName: "乙店",
            merchantActive: true,
            selectedCount: 1,
            selectedGoodsCents: 10000,
            canCheckout: false,
            mixedProgress: [],
            lines: [
              {
                listingId: "off_b",
                merchantId: "mer_b",
                title: "封箱胶带",
                unit: "卷",
                quantity: 5,
                selected: true,
                minOrderQty: 10,
                purchaseStep: 5,
                available: 50,
                unitPriceCents: 2000,
                lineSubtotalCents: 10000,
                statusCode: "BELOW_MINIMUM",
              },
            ],
          },
        ],
      });
      const page = mockPage("cart", {
        request: async (url) => {
          requestedPaths.push(url);
          assert.equal(url, "/api/cart", "cart must not perform N+1 catalog calls");
          return sampleCart();
        },
        command: async (name, body) => {
          commandCalls.push([name, JSON.parse(JSON.stringify(body))]);
          currentVersion += 1;
          return { id: "buyer_1", version: currentVersion, items: [] };
        },
      });
      await page.load();
      assert.equal(requestedPaths.length, 1);
      assert.equal(page.data.groups.length, 2);
      assert.equal(page.data.groups[0].selectedGoodsText, "300.00");
      assert.equal(page.data.groups[0].lines[0].unitPriceText, "30.00");

      await page.edit({
        currentTarget: { dataset: { id: "off_a" } },
        detail: { value: "15" },
      });
      assert.deepEqual(commandCalls[0], [
        "cart.change",
        { listingId: "off_a", quantity: 15, expectedVersion: 2, selected: true },
      ]);

      await page.remove({ currentTarget: { dataset: { id: "off_a" } } });
      assert.deepEqual(commandCalls[1], [
        "cart.change",
        { listingId: "off_a", quantity: 0, expectedVersion: 3 },
      ]);

      // 负向：未满足起批量的店铺不能跳转结算
      page.checkout({ currentTarget: { dataset: { id: "mer_b" } } });
      assert.equal(page._navCalls.length, 0);
      assert(page.data.error.includes("起批量"));

      // 正向：单店铺结算只写入该店铺已勾选商品（遵守 ONE_MERCHANT_PER_ORDER）
      page.checkout({ currentTarget: { dataset: { id: "mer_a" } } });
      assert.equal(page._navCalls.length, 1);
      assert.equal(page._navCalls[0].type, "navigateTo");
      assert.equal(page._navCalls[0].url, "/pages/checkout/index");
      assert.deepEqual(page._storage.get("market.checkout.selections"), [
        { listingId: "off_a", quantity: 10, quotationId: "" },
      ]);
    },
  );
  await test(
    "C022",
    "tabBar页面跳转统一走wx.switchTab且无违规navigateTo/navigator",
    () => {
      const app = JSON.parse(
        fs.readFileSync(path.join(mini, "app.json"), "utf8"),
      );
      const tabSet = new Set(app.tabBar.list.map((x) => "/" + x.pagePath));
      const m = mockApi();
      assert.deepEqual(new Set(m.api.TAB_PAGES), tabSet);

      m.api.go("/pages/cart/index");
      m.api.go("/pages/clearance/index?q=test");
      m.api.go("/pages/shop/index?merchantId=m1");
      m.api.go("/pages/order/index?id=o1", { redirect: true });

      assert.deepEqual(m.navCalls, [
        { type: "switchTab", url: "/pages/cart/index" },
        { type: "switchTab", url: "/pages/clearance/index" },
        { type: "navigateTo", url: "/pages/shop/index?merchantId=m1" },
        { type: "redirectTo", url: "/pages/order/index?id=o1" },
      ]);

      function walk(dir) {
        return fs
          .readdirSync(dir, { withFileTypes: true })
          .flatMap((e) =>
            e.isDirectory()
              ? walk(path.join(dir, e.name))
              : [path.join(dir, e.name)],
          );
      }
      for (const file of walk(mini).filter((x) => x.endsWith(".wxml"))) {
        const text = fs.readFileSync(file, "utf8");
        for (const match of text.matchAll(/<navigator\b([^>]*)>/g)) {
          const attrs = match[1];
          const urlMatch = attrs.match(/\burl="([^"]+)"/);
          if (!urlMatch) continue;
          const clean = urlMatch[1].split("?")[0];
          if (tabSet.has(clean)) {
            assert(
              /open-type="switchTab"/.test(attrs),
              "navigator to tabBar page missing open-type=switchTab in " + file,
            );
          }
        }
      }
      for (const file of walk(mini).filter((x) => x.endsWith(".js"))) {
        if (file.endsWith(path.join("utils", "api.js")) || file.endsWith(path.join("utils", "ui.js")))
          continue;
        const text = fs.readFileSync(file, "utf8");
        for (const match of text.matchAll(
          /wx\.(?:navigateTo|redirectTo)\(\s*\{\s*url:\s*['"]([^'"]+)['"]/g,
        )) {
          const clean = match[1].split("?")[0];
          assert(
            !tabSet.has(clean),
            "illegal navigateTo/redirectTo to tabBar page " + clean + " in " + file,
          );
        }
      }
    },
  );
  await test(
    "C023",
    "错误映射输出可读中文并保留requestId与未登录/无权限状态",
    async () => {
      const m = mockApi();
      const stepErr = m.errors.fromResponse(422, {
        code: "INVALID_PURCHASE_STEP",
        requestId: "req-step-1",
      });
      assert(stepErr.message.includes("步长"));
      assert(!stepErr.message.includes("req-step-1"));
      assert.equal(stepErr.ref, "INVALID_PURCHASE_STEP · req-step-1");
      assert.equal(stepErr.loginRequired, false);

      const merchantErr = m.errors.fromResponse(422, {
        code: "ONE_MERCHANT_PER_ORDER",
        requestId: "req-m-1",
      });
      assert(merchantErr.message.includes("同一家店铺"));
      assert.equal(merchantErr.ref, "ONE_MERCHANT_PER_ORDER · req-m-1");

      const credErr = m.errors.fromResponse(401, {
        code: "INVALID_CREDENTIALS",
        requestId: "req-auth-1",
      });
      assert.equal(credErr.message, "账号或密码错误");
      assert.equal(credErr.loginRequired, false);

      const unauthErr = m.errors.fromResponse(401, {
        code: "UNAUTHORIZED",
        requestId: "req-auth-2",
      });
      assert.equal(unauthErr.loginRequired, true);

      const forbiddenErr = m.errors.fromResponse(403, {
        code: "FORBIDDEN",
        requestId: "req-403",
      });
      assert.equal(forbiddenErr.forbidden, true);

      const page = mockPage("clearance", {
        request: async () => {
          throw forbiddenErr;
        },
      });
      await page.search();
      assert.equal(page.data.authState, "FORBIDDEN");
      assert.equal(page.data.errorRef, "FORBIDDEN · req-403");
    },
  );
  await test(
    "C024",
    "店铺页加载/api/shops与/api/catalog且无字段时不伪造卖家身份徽标",
    async () => {
      const calls = [];
      const page = mockPage("shop", {
        request: async (url) => {
          calls.push(url);
          if (url === "/api/shops/mer_1") {
            return {
              merchantId: "mer_1",
              shopName: "易富路自营店",
              intro: "源头直发",
              servicePhone: "400-800-0001",
              pickupAddress: "一号仓自提点",
              categories: ["PACKAGING"],
            };
          }
          if (url === "/api/categories") {
            return [{ code: "PACKAGING", name: "包装耗材" }];
          }
          return {
            items: [
              {
                id: "off_1",
                scene: "WHOLESALE",
                merchantId: "mer_1",
                merchantName: "易富路自营店",
                title: "加厚纸箱",
                category: "PACKAGING",
                unit: "个",
                minOrderQty: 20,
                purchaseStep: 10,
                priceCents: 250,
                tiers: [{ threshold: 1, unitPriceCents: 250 }],
                available: 100,
                availability: "AVAILABLE",
                images: ["ev_1"],
              },
            ],
            nextCursor: null,
          };
        },
      });
      page.onLoad({ merchantId: "mer_1" });
      await new Promise((r) => setTimeout(r, 20));
      assert(calls.includes("/api/shops/mer_1"));
      assert(calls.includes("/api/catalog?merchantId=mer_1"));
      assert.deepEqual(page.data.shopCategories, ["包装耗材"]);
      assert.equal(page.data.items[0].availabilityText, "有货");
      assert.equal(
        page.data.items[0].thumb,
        "https://test.invalid/api/media/off_1/ev_1",
      );

      await page.pickScene({ currentTarget: { dataset: { scene: "CLEARANCE" } } });
      assert(calls.includes("/api/catalog?merchantId=mer_1&scene=CLEARANCE"));

      // 验证 seller-badge 组件：字段缺失时绝不伪造徽标，显式提供合法枚举时正常映射
      let compDef;
      vm.runInNewContext(
        fs.readFileSync(
          path.join(mini, "components/seller-badge/index.js"),
          "utf8",
        ),
        { Component: (c) => (compDef = c), Object },
      );
      const badgeState = Object.assign({}, compDef.data);
      const badgeCtx = { setData: (p) => Object.assign(badgeState, p) };
      compDef.observers.source.call(badgeCtx, { shopName: "易富路自营旗舰店" });
      assert.equal(badgeState.label, "");
      compDef.observers.source.call(badgeCtx, { sellerType: "UNKNOWN_TYPE" });
      assert.equal(badgeState.label, "");
      compDef.observers.source.call(badgeCtx, { sellerType: "SELF_OPERATED" });
      assert.equal(badgeState.label, "自营");
    },
  );
  await test(
    "C025",
    "详情页支持多规格切换与起批步长正反例拦截",
    async () => {
      const listings = {
        off_500: {
          id: "off_500",
          scene: "WHOLESALE",
          merchantId: "mer_1",
          merchantName: "包装厂店",
          title: "注塑奶茶杯 500ml",
          category: "PACKAGING",
          spuId: "spu_cup",
          skuCode: "CUP-500",
          specs: { 容量: "500ml" },
          unit: "包",
          minOrderQty: 10,
          purchaseStep: 5,
          priceCents: 3000,
          tiers: [
            { threshold: 1, unitPriceCents: 3000 },
            { threshold: 20, unitPriceCents: 2600 },
          ],
          available: 25,
          availability: "AVAILABLE",
          deliveryMethods: ["SHIP", "PICKUP"],
          deliveryFeeCents: 1000,
          images: ["img_500"],
          siblingSkus: [
            {
              listingId: "off_500",
              skuCode: "CUP-500",
              title: "500ml",
              specs: { 容量: "500ml" },
              available: 25,
              priceCents: 3000,
            },
            {
              listingId: "off_700",
              skuCode: "CUP-700",
              title: "700ml",
              specs: { 容量: "700ml" },
              available: 40,
              priceCents: 3500,
            },
          ],
        },
        off_700: {
          id: "off_700",
          scene: "WHOLESALE",
          merchantId: "mer_1",
          merchantName: "包装厂店",
          title: "注塑奶茶杯 700ml",
          category: "PACKAGING",
          spuId: "spu_cup",
          skuCode: "CUP-700",
          specs: { 容量: "700ml" },
          unit: "包",
          minOrderQty: 10,
          purchaseStep: 5,
          priceCents: 3500,
          tiers: [{ threshold: 1, unitPriceCents: 3500 }],
          available: 40,
          availability: "AVAILABLE",
          deliveryMethods: ["SHIP"],
          deliveryFeeCents: 1000,
          images: ["img_700"],
          siblingSkus: [
            {
              listingId: "off_500",
              skuCode: "CUP-500",
              title: "500ml",
              specs: { 容量: "500ml" },
              available: 25,
              priceCents: 3000,
            },
            {
              listingId: "off_700",
              skuCode: "CUP-700",
              title: "700ml",
              specs: { 容量: "700ml" },
              available: 40,
              priceCents: 3500,
            },
          ],
        },
      };
      let cmdCount = 0;
      const page = mockPage("detail", {
        request: async (url) => {
          if (url === "/api/categories") return [{ code: "PACKAGING", name: "包装耗材" }];
          const id = url.split("/").pop();
          return listings[id];
        },
        command: async () => {
          cmdCount++;
          return {};
        },
      });
      page.onLoad({ id: "off_500" });
      await page.load("off_500");
      assert.equal(page.data.qty, "10");
      assert.equal(page.data.activeUnitPriceText, "30.00");
      assert.equal(page.data.specGroups.length, 1);
      assert.equal(page.data.specGroups[0].values[1].listingId, "off_700");

      // 步进加购命中阶梯价并受库存上限约束
      page.plus();
      page.plus();
      assert.equal(page.data.qty, "20");
      assert.equal(page.data.activeUnitPriceText, "26.00");
      page.plus();
      page.plus();
      assert.equal(page.data.qty, "25");

      // 负向：手工输入非法步长 12 时禁止提交
      page.qtyInput({ detail: { value: "12" } });
      assert.equal(page.data.canSubmit, false);
      assert(page.data.qtyHint.includes("整数倍"));
      await page.add();
      assert.equal(cmdCount, 0);

      // 切换规格到 700ml
      await page.pickSpec({ currentTarget: { dataset: { listingId: "off_700" } } });
      assert.equal(page.data.id, "off_700");
      assert.equal(page.data.activeUnitPriceText, "35.00");
    },
  );
  await test("C026", "订单列表支持中文状态筛选且结算自提自动带出店铺地址", async () => {
    const orderUrls = [];
    const ordersPage = mockPage("orders", {
      request: async (url) => {
        orderUrls.push(url);
        return {
          items: [
            {
              id: "ord_1",
              scene: "WHOLESALE",
              state: "PENDING_PAYMENT",
              paymentState: "UNPAID",
              goodsCents: 10000,
              freightCents: 500,
              totalCents: 10500,
              delivery: { method: "SHIP", receiver: "王店长", phone: "13800000000", address: "测试路1号" },
              lines: [{ lineId: "l1", title: "加厚垃圾袋", quantity: 10, goodsCents: 10000 }],
            },
          ],
          nextCursor: "",
        };
      },
    });
    await ordersPage.pickTab({ currentTarget: { dataset: { code: "PENDING_PAYMENT" } } });
    assert.equal(
      orderUrls[0],
      "/api/query?view=orders&scope=buyer&state=PENDING_PAYMENT",
    );
    assert.equal(ordersPage.data.items[0].stateText, "待付款");

    let previewBody = null;
    const checkoutPage = mockPage("checkout", {
      request: async (url) => {
        if (url.startsWith("/api/catalog/")) {
          return {
            id: "off_1",
            scene: "WHOLESALE",
            merchantId: "mer_1",
            merchantName: "一号店",
            title: "打包带",
            unit: "卷",
            deliveryMethods: ["SHIP", "PICKUP"],
          };
        }
        return {
          merchantId: "mer_1",
          shopName: "一号店",
          pickupAddress: "深圳龙岗自提仓A区",
          servicePhone: "0755-12345678",
        };
      },
      command: async (name, body) => {
        previewBody = [name, body];
        return {
          id: "q_1",
          goodsCents: 5000,
          freightCents: 0,
          totalCents: 5000,
          expiresAt: "2027-01-01T10:00:00Z",
          lines: [{ lineId: "off_1", title: "打包带", quantity: 5, goodsCents: 5000 }],
          pricingBreakdown: [{ lineId: "off_1", unitPriceCents: 1000, explain: "命中阶梯 >=1卷" }],
        };
      },
    });
    checkoutPage._storage.set("market.checkout.selections", [
      { listingId: "off_1", quantity: 5, quotationId: "" },
    ]);
    checkoutPage.onLoad();
    await new Promise((r) => setTimeout(r, 20));
    checkoutPage.pickMethod({ currentTarget: { dataset: { method: "PICKUP" } } });
    checkoutPage.setData({ receiver: "李经理", phone: "13900000000" });
    await checkoutPage.preview();
    assert.equal(previewBody[0], "checkout.preview");
    assert.equal(previewBody[1].delivery.method, "PICKUP");
    assert.equal(previewBody[1].delivery.address, "深圳龙岗自提仓A区");
    assert.equal(checkoutPage.data.quote.totalText, "50.00");
  });
}

module.exports = { registerChecks };
