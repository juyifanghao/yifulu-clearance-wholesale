/* 使用真实客户端JS与Mock微信容器验证契约。不是微信开发者工具或浏览器真机测试。 */
const fs = require("fs"),
  path = require("path"),
  vm = require("vm"),
  assert = require("assert");
const root = path.resolve(__dirname, "../..");
const mini = path.join(root, "clients/mini-program");
let pass = 0,
  fail = 0;
const rows = [];
async function test(id, name, fn) {
  try {
    await fn();
    pass++;
    rows.push({ id, name, result: "PASS" });
    console.log("PASS", id, name);
  } catch (e) {
    fail++;
    rows.push({ id, name, result: "FAIL", error: e.message });
    console.log("FAIL", id, name, e.stack);
  }
}
function loadModule(relPath, customRequire, extraGlobals = {}) {
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(mini, relPath), "utf8"),
    Object.assign(
      {
        module,
        exports: module.exports,
        require: customRequire,
        console,
        Uint8Array,
        Promise,
        Date,
        Math,
        Number,
        String,
        Boolean,
        Object,
        Array,
        Set,
        Map,
        Error,
        JSON,
        encodeURIComponent,
      },
      extraGlobals,
    ),
  );
  return module.exports;
}
function mockApi(wxOverrides = {}) {
  const storage = new Map();
  const calls = [];
  const navCalls = [];
  const responses = [];
  const wx = Object.assign(
    {
      getStorageSync: (k) => storage.get(k),
      setStorageSync: (k, v) => storage.set(k, v),
      removeStorageSync: (k) => storage.delete(k),
      request: (r) => {
        calls.push(r);
        const f = responses.shift();
        if (!f) throw new Error("Missing mock response for " + r.url);
        f(r);
      },
      navigateTo: (r) => {
        const entry = Object.assign({ type: "navigateTo" }, r);
        calls.push(entry);
        navCalls.push(entry);
      },
      redirectTo: (r) => {
        const entry = Object.assign({ type: "redirectTo" }, r);
        calls.push(entry);
        navCalls.push(entry);
      },
      switchTab: (r) => {
        const entry = Object.assign({ type: "switchTab" }, r);
        calls.push(entry);
        navCalls.push(entry);
      },
    },
    wxOverrides,
  );
  const errorsMod = loadModule("utils/errors.js", () => ({}));
  const api = loadModule(
    "utils/api.js",
    (p) => {
      if (p.includes("generated/commands"))
        return require(path.join(mini, "generated/commands.js"));
      if (p.includes("errors")) return errorsMod;
      return { apiBase: "https://test.invalid/" };
    },
    { wx },
  );
  return { api, errors: errorsMod, wx, calls, navCalls, responses, storage };
}
function mockPage(name, apiOverrides, wxExtra = {}) {
  let definition;
  const storage = new Map();
  const navCalls = [];
  const wx = Object.assign(
    {
      navigateTo(r) {
        navCalls.push(Object.assign({ type: "navigateTo" }, r));
      },
      redirectTo(r) {
        navCalls.push(Object.assign({ type: "redirectTo" }, r));
      },
      switchTab(r) {
        navCalls.push(Object.assign({ type: "switchTab" }, r));
      },
      navigateBack(r) {
        navCalls.push(Object.assign({ type: "navigateBack" }, r));
      },
      setNavigationBarTitle() {},
      stopPullDownRefresh() {},
      setStorageSync(k, v) {
        storage.set(k, v);
      },
      getStorageSync(k) {
        return storage.has(k) ? storage.get(k) : null;
      },
      removeStorageSync(k) {
        storage.delete(k);
      },
      showToast() {},
    },
    wxExtra,
  );
  const baseApi = Object.assign(
    {
      TAB_PAGES: [
        "/pages/home/index",
        "/pages/clearance/index",
        "/pages/wholesale/index",
        "/pages/cart/index",
        "/pages/orders/index",
      ],
      session: () => ({ token: "mock-token", userId: "buyer_1" }),
      requireLogin: () => true,
      url: (p) => "https://test.invalid" + p,
    },
    apiOverrides,
  );
  if (!baseApi.go) {
    baseApi.go = (targetUrl, opts = {}) => {
      const clean = String(targetUrl || "").split("?")[0];
      if (baseApi.TAB_PAGES.includes(clean)) return wx.switchTab({ url: clean });
      if (opts.redirect) return wx.redirectTo({ url: targetUrl });
      return wx.navigateTo({ url: targetUrl });
    };
  }
  const ui = loadModule(
    "utils/ui.js",
    (p) => {
      if (p.includes("./api")) return baseApi;
      throw new Error("Unexpected require in ui.js: " + p);
    },
    { wx },
  );
  const configMod = {
    apiBase: "https://test.invalid",
    allowDevelopmentPassword: false,
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(mini, "pages", name, "index.js"), "utf8"),
    {
      Page: (p) => (definition = p),
      require: (p) => {
        if (p.includes("utils/ui")) return ui;
        if (p.includes("config")) return configMod;
        throw new Error("Unexpected require in page " + name + ": " + p);
      },
      wx,
      console,
      Date,
      Math,
      Number,
      String,
      Boolean,
      Object,
      Array,
      Promise,
      Error,
      JSON,
      encodeURIComponent,
    },
  );
  const page = Object.assign({}, definition, {
    data: structuredClone(definition.data),
    setData(p) {
      Object.assign(this.data, p);
    },
  });
  page._wx = wx;
  page._storage = storage;
  page._navCalls = navCalls;
  return page;
}
(async () => {
  await test("C001", "小程序所有注册页面与tabBar都有完整四件套", () => {
    const config = JSON.parse(
      fs.readFileSync(path.join(mini, "app.json"), "utf8"),
    );
    assert.equal(config.pages.length, 12);
    for (const page of config.pages)
      for (const ext of ["js", "json", "wxml", "wxss"])
        assert(
          fs.existsSync(path.join(mini, page + "." + ext)),
          "missing " + page + "." + ext,
        );
    assert(config.pages.includes("pages/clearance/index"));
    assert(config.pages.includes("pages/wholesale/index"));
    assert(config.pages.includes("pages/shop/index"));
    assert(config.tabBar && Array.isArray(config.tabBar.list));
    assert.equal(config.tabBar.list.length, 5);
    for (const tab of config.tabBar.list) {
      assert(config.pages.includes(tab.pagePath), "unregistered tab " + tab.pagePath);
    }
  });
  await test("C002", "微信登录默认而非开发密码开关", () => {
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.join(mini, "config.js"), "utf8"), {
      module,
    });
    assert.equal(module.exports.allowDevelopmentPassword, false);
  });
  await test("C003", "业务请求携带本小程序Bearer而非来源身份头", async () => {
    const m = mockApi();
    m.api.setSession({ token: "test-token", userId: "u" });
    m.responses.push((r) =>
      r.success({ statusCode: 200, data: { data: { ok: true } } }),
    );
    assert((await m.api.request("/api/me")).ok);
    assert.equal(m.calls[0].header.Authorization, "Bearer test-token");
    assert.equal(m.calls[0].url, "https://test.invalid/api/me");
    assert(!m.calls[0].header["X-User-Id"]);
  });
  await test("C004", "未登录不能发业务写命令", async () => {
    const m = mockApi();
    await assert.rejects(
      () => m.api.command("order.place", { checkoutQuoteId: "q" }),
      (err) => err.code === "LOGIN_REQUIRED" && err.loginRequired === true,
    );
    assert.equal(m.calls.length, 0);
  });
  await test("C005", "网络未知重试保持同一幂等键", async () => {
    const m = mockApi();
    m.api.setSession({ token: "t", userId: "u" });
    m.responses.push((r) => r.fail());
    await assert.rejects(() =>
      m.api.command("order.place", { checkoutQuoteId: "q" }),
    );
    m.responses.push((r) =>
      r.success({ statusCode: 200, data: { data: { id: "o" } } }),
    );
    const o = await m.api.command("order.place", { checkoutQuoteId: "q" });
    assert.equal(o.id, "o");
    assert.equal(
      m.calls[0].header["Idempotency-Key"],
      m.calls[1].header["Idempotency-Key"],
    );
  });
  await test("C006", "已成功动作再次新提交使用新key", async () => {
    const m = mockApi();
    m.api.setSession({ token: "t", userId: "u" });
    for (let i = 0; i < 2; i++) {
      m.responses.push((r) =>
        r.success({ statusCode: 200, data: { data: { id: "c" } } }),
      );
      await m.api.command("cart.change", {
        listingId: "s",
        quantity: 2,
        expectedVersion: 0,
      });
    }
    assert.notEqual(
      m.calls[0].header["Idempotency-Key"],
      m.calls[1].header["Idempotency-Key"],
    );
  });
  await test("C007", "不同账号不共享待确认指令key", async () => {
    const m = mockApi();
    for (const userId of ["u1", "u2"]) {
      m.api.setSession({ token: userId, userId });
      m.responses.push((r) => r.fail());
      await assert.rejects(() =>
        m.api.command("order.place", { checkoutQuoteId: "q" }),
      );
    }
    assert.notEqual(
      m.calls[0].header["Idempotency-Key"],
      m.calls[1].header["Idempotency-Key"],
    );
  });
  await test("C008", "401删除失效会话", async () => {
    const m = mockApi();
    m.api.setSession({ token: "t", userId: "u" });
    m.responses.push((r) =>
      r.success({
        statusCode: 401,
        data: { code: "UNAUTHORIZED", requestId: "r" },
      }),
    );
    await assert.rejects(() => m.api.request("/api/me"));
    assert.equal(m.api.session(), null);
  });
  await test("C009", "报价页面使用真实goodsTotalCents字段", async () => {
    const page = mockPage("quotes", {
      all: async () => [{ id: "q", goodsTotalCents: 12345, state: "ISSUED" }],
    });
    await page.load();
    assert.equal(page.data.items[0].goodsText, "123.45");
  });
  await test(
    "C010",
    "订单页银行渠道和证据用途匹配后端BANK/PAYMENT",
    async () => {
      const calls = [];
      const api = {
        command: async (n, b) => {
          calls.push([n, b]);
          return n === "payment.create"
            ? { id: "pay", channel: "BANK" }
            : { id: "v" };
        },
        upload: async (purpose) => {
          assert.equal(purpose, "PAYMENT");
          return { id: "f" };
        },
      };
      const page = mockPage("order", api);
      page.data.id = "o";
      page.load = async () => {};
      await page.voucher();
      assert.equal(page.data.error, "");
      assert.equal(calls[0][1].channel, "BANK");
      assert.equal(calls[1][0], "payment.voucher");
      assert.equal(calls[1][1].evidenceIds[0], "f");
    },
  );
  await test("C011", "支付前端成功仍查服务端，不自行置已付", async () => {
    const steps = [];
    const api = {
      command: async () => ({ id: "p", channel: "WECHAT" }),
      request: async (url) => {
        steps.push(url);
        return url.endsWith("prepay")
          ? {
              timeStamp: "1",
              nonceStr: "n",
              packageValue: "prepay_id=x",
              signType: "RSA",
              paySign: "s",
            }
          : {};
      },
    };
    const page = mockPage("order", api, {
      requestPayment: (p) => {
        assert.equal(p.package, "prepay_id=x");
        steps.push("client-pay");
        p.success();
      },
    });
    page.data.id = "o";
    page.load = async () => {};
    await page.pay();
    assert.equal(page.data.error, "");
    assert.deepEqual(steps, [
      "/api/wechat/prepay",
      "client-pay",
      "/api/wechat/query",
    ]);
    assert.equal(page.data.order, null);
  });
  await test("C012", "付款网络失败保留错误而非被刷新清空", async () => {
    const page = mockPage("order", {
      command: async () => {
        throw new Error("network-unknown");
      },
    });
    page.data.id = "o";
    let refreshed = false;
    page.load = async () => {
      refreshed = true;
      page.setData({ error: "" });
    };
    await page.pay();
    assert.equal(page.data.error, "network-unknown");
    assert.equal(refreshed, false);
  });
  await test("C013", "结算只提交服务器quoteId不传价格", async () => {
    const calls = [];
    const page = mockPage("checkout", {
      command: async (n, b) => {
        calls.push([n, b]);
        return { id: "o" };
      },
    });
    page.data.quote = { id: "q", totalCents: 1 };
    await page.submit();
    assert.equal(calls[0][0], "order.place");
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0][1])), {
      checkoutQuoteId: "q",
    });
  });
  await test("C014", "重复收货发累计值不是无条件增量", async () => {
    const calls = [];
    const page = mockPage(
      "order",
      {
        command: async (n, b) => {
          calls.push([n, b]);
          return {};
        },
      },
      { showModal: (p) => p.success({ confirm: true }) },
    );
    page.data.shipments = [{ id: "s", quantities: { line1: 3 } }];
    page.load = async () => {};
    await page.receive({ currentTarget: { dataset: { id: "s" } } });
    assert.equal(calls[0][0], "shipment.receive");
    assert.equal(calls[0][1].cumulative.line1, 3);
  });
  await test("C015", "客户端静态命令均存在真实路由表", () => {
    const registry = JSON.parse(
      fs.readFileSync(
        path.join(root, "docs/api/command-registry.json"),
        "utf8",
      ),
    );
    function walk(dir) {
      return fs
        .readdirSync(dir, { withFileTypes: true })
        .flatMap((e) =>
          e.isDirectory()
            ? walk(path.join(dir, e.name))
            : [path.join(dir, e.name)],
        );
    }
    for (const file of walk(mini).filter((x) => x.endsWith(".js"))) {
      const s = fs.readFileSync(file, "utf8");
      for (const m of s.matchAll(/api\.command\(\s*['"]([^'"]+)['"]/g))
        assert(registry[m[1]], "unknown command " + m[1] + " in " + file);
    }
  });
  await test("C016", "管理端源码和旧操作台均不使用危险HTML注入", () => {
    const legacy = fs.readFileSync(
      path.join(root, "tools/legacy-operator/ui.js"),
      "utf8",
    );
    assert(!legacy.includes(".innerHTML"));
    assert(legacy.includes("textContent"));
    assert(!legacy.includes("payment.testConfirm"));
    const walk = (dir) =>
      fs
        .readdirSync(dir, { withFileTypes: true })
        .flatMap((entry) =>
          entry.isDirectory()
            ? walk(path.join(dir, entry.name))
            : [path.join(dir, entry.name)],
        );
    for (const file of walk(path.join(root, "clients/admin-web/src")).filter(
      (value) => /\.[jt]sx?$/.test(value),
    )) {
      assert(!fs.readFileSync(file, "utf8").includes("dangerouslySetInnerHTML"));
    }
  });
  await test("C017", "页面中的售后等链接必须指向真实页面", () => {
    const app = JSON.parse(
      fs.readFileSync(path.join(mini, "app.json"), "utf8"),
    );
    for (const p of app.pages) {
      for (const extension of ["js", "wxml"]) {
        const text = fs.readFileSync(
          path.join(mini, p + "." + extension),
          "utf8",
        );
        for (const match of text.matchAll(/\/pages\/([a-z-]+)\/index/g))
          assert(app.pages.includes("pages/" + match[1] + "/index"));
      }
    }
  });
  await test("C018", "小程序命令常量与OpenAPI生成结果一致", () => {
    const generated = require(path.join(mini, "generated/commands.js"));
    const registry = JSON.parse(
      fs.readFileSync(path.join(root, "docs/api/command-registry.json"), "utf8"),
    );
    assert.deepEqual(generated.ALL, Object.keys(registry).sort());
  });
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
  const result = {
    passed: pass,
    failed: fail,
    environment:
      "Node VM with actual client JS and Mock wx/API. NOT WeChat Developer Tools, NOT browser UI acceptance.",
    checks: rows,
  };
  fs.writeFileSync(
    path.join(root, "verification/results/client-summary.json"),
    JSON.stringify(result, null, 2),
  );
  console.log("RESULT passed=" + pass + " failed=" + fail);
  process.exitCode = fail ? 1 : 0;
})();
