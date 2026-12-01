/* 使用真实客户端JS与Mock微信容器验证契约。不是微信开发者工具或浏览器真机测试。 */
const fs = require("fs"),
  path = require("path"),
  vm = require("vm"),
  assert = require("assert");
const root = path.resolve(__dirname, "../..");
const mini = path.join(root, "clients/mini-program");
const webSrcRoot = path.join(root, "clients/admin-web/src");
function listWebDirFiles(relDir) {
  const fullDir = path.join(webSrcRoot, relDir);
  if (!fs.existsSync(fullDir)) return [];
  return fs
    .readdirSync(fullDir)
    .filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"))
    .sort()
    .map((f) => [
      `${relDir}/${f}`,
      fs.readFileSync(path.join(fullDir, f), "utf8"),
    ]);
}
function readWebBundle(entryRel, subDirRel) {
  const parts = [fs.readFileSync(path.join(webSrcRoot, entryRel), "utf8")];
  for (const [, text] of listWebDirFiles(subDirRel)) {
    parts.push(text);
  }
  return parts.join("\n");
}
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
    assert.equal(config.pages.length, 15);
    assert(config.pages.includes("pages/invoices/index"));
    assert(config.pages.includes("pages/account/index"));
    assert(config.pages.includes("pages/privacy/index"));
    assert.strictEqual(config.__usePrivacyCheck__, true);
    assert.deepStrictEqual(config.requiredPrivateInfos, ["chooseAddress"]);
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
  await test("C002", "微信登录默认而非开发密码开关且apiBase为HTTPS", () => {
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(path.join(mini, "config.js"), "utf8"), {
      module,
    });
    assert.equal(module.exports.allowDevelopmentPassword, false);
    assert.equal(typeof module.exports.apiBase, "string");
    assert(
      module.exports.apiBase.startsWith("https://"),
      `config.js apiBase must start with https://, got ${module.exports.apiBase}`,
    );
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
  await test(
    "C032",
    "管理端平台治理与财务工作台全部对接真实命令契约并明确标注模拟资金通道",
    () => {
      const management = readWebBundle(
        "pages/Management.tsx",
        "pages/management",
      );
      const products = fs.readFileSync(
        path.join(root, "clients/admin-web/src/pages/Products.tsx"),
        "utf8",
      );
      const finance = readWebBundle(
        "pages/PlatformFinancePage.tsx",
        "pages/finance",
      );
      const apiSrc = fs.readFileSync(
        path.join(root, "clients/admin-web/src/services/api.ts"),
        "utf8",
      );

      for (const cmd of [
        "merchant.review",
        "merchant.sellerType",
        "merchant.suspend",
        "merchant.restore",
        "listing.review",
        "category.save",
      ]) {
        assert(
          apiSrc.includes(`"${cmd}"`),
          `api.ts must wire command ${cmd}`,
        );
      }
      assert(
        apiSrc.includes('"/api/wechat/refund"'),
        "api.ts must wire POST /api/wechat/refund",
      );
      assert(
        apiSrc.includes("expectedContentVersion"),
        "listing.review rejection must pass expectedContentVersion",
      );

      for (const cmd of [
        "payment.testConfirm",
        "payment.verifyBank",
        "refund.confirm",
        "finance.reconcile",
      ]) {
        assert(
          finance.includes(`"${cmd}"`),
          `PlatformFinancePage must wire command ${cmd}`,
        );
      }
      assert(finance.includes("providerTradeNo"));
      assert(finance.includes("bankReference"));
      assert(finance.includes("externalReference"));
      assert(
        finance.includes("非真实资金") && finance.includes("SIMULATOR"),
        "PlatformFinancePage must clearly label simulated channels as non-real funds",
      );

      for (const cmd of [
        "aftersales.review",
        "refund.request",
        "platform.roles",
        "role.binding",
        "role.create",
      ]) {
        assert(
          management.includes(`"${cmd}"`),
          `Management.tsx must wire command ${cmd}`,
        );
      }
      assert(products.includes("CategoryDictionaryModal"));
    },
  );
  await test(
    "C033",
    "管理端平台权限门禁、职责分离负向错误映射完整且平台页面无CSP内联样式违规",
    () => {
      const uiSrc = fs.readFileSync(
        path.join(root, "clients/admin-web/src/components/ui.tsx"),
        "utf8",
      );
      const apiSrc = fs.readFileSync(
        path.join(root, "clients/admin-web/src/services/api.ts"),
        "utf8",
      );
      assert(
        uiSrc.includes(
          'finance: ["platform.payment.verify", "platform.reconciliation.read"]',
        ),
        "finance section must be gated by platform.payment.verify / platform.reconciliation.read",
      );
      for (const code of [
        "SELF_APPROVAL_FORBIDDEN",
        "SELF_ARBITRATION_FORBIDDEN",
        "MAKER_CHECKER_REQUIRED",
        "CONTENT_VERSION_CONFLICT",
        "SELLER_TYPE_UNCHANGED",
        "REFUND_CHANNEL_ADAPTER_REQUIRED",
      ]) {
        assert(
          apiSrc.includes(code),
          `api.ts errorMessages must surface negative code ${code}`,
        );
      }
      for (const rel of [
        "clients/admin-web/src/pages/Dashboards.tsx",
        "clients/admin-web/src/pages/Management.tsx",
        "clients/admin-web/src/pages/Products.tsx",
        "clients/admin-web/src/pages/PlatformFinancePage.tsx",
        "clients/admin-web/src/constants/domainLabels.ts",
      ]) {
        const text = fs.readFileSync(path.join(root, rel), "utf8");
        assert(
          !text.includes("style={{"),
          `${rel} must not use inline style={{}} under strict style-src 'self' CSP`,
        );
      }
      for (const [subRel, text] of [
        ...listWebDirFiles("pages/management"),
        ...listWebDirFiles("pages/finance"),
      ]) {
        assert(
          !text.includes("style={{"),
          `clients/admin-web/src/${subRel} must not use inline style={{}} under strict style-src 'self' CSP`,
        );
      }
      const refundsSrc = fs.readFileSync(
        path.join(root, "clients/admin-web/src/pages/finance/RefundsSection.tsx"),
        "utf8",
      );
      const paymentsSrc = fs.readFileSync(
        path.join(root, "clients/admin-web/src/pages/finance/PaymentsSection.tsx"),
        "utf8",
      );
      assert(
        refundsSrc.includes("本人发起的退款需另一位财务复核") &&
          refundsSrc.includes("refund.requestedBy === currentUserId") &&
          refundsSrc.includes("申请人") &&
          refundsSrc.includes("复核人"),
        "RefundsSection.tsx must enforce dual-person finance maker-checker UI guard and show requester/approver",
      );
      assert(
        !paymentsSrc.includes('"refund.confirm"'),
        "PaymentsSection.tsx must not perform single-user reverseLate + refund.confirm bypass",
      );
    },
  );
  await test(
    "C034",
    "管理端完整对接代发供应商、独立供应商门户、自营开票与微信发货同步真实契约且无CSP内联样式",
    () => {
      const finance = readWebBundle(
        "pages/PlatformFinancePage.tsx",
        "pages/finance",
      );
      const suppliers = fs.readFileSync(
        path.join(root, "clients/admin-web/src/pages/merchant/SuppliersPage.tsx"),
        "utf8",
      );
      const portal = fs.readFileSync(
        path.join(root, "clients/admin-web/src/pages/SupplierPortalPage.tsx"),
        "utf8",
      );
      const apiSrc = fs.readFileSync(
        path.join(root, "clients/admin-web/src/services/api.ts"),
        "utf8",
      );
      for (const cmd of [
        "invoice.issue",
        "invoice.reject",
        "invoice.markRedFlushed",
        "wechatShipping.retry",
      ]) {
        assert(finance.includes(`"${cmd}"`), `PlatformFinancePage must wire ${cmd}`);
      }
      for (const cmd of [
        "supplier.create",
        "supplier.update",
        "supplier.setState",
        "supplier.setMembers",
        "supplier.revokeApiKey",
      ]) {
        assert(suppliers.includes(`"${cmd}"`), `SuppliersPage must wire ${cmd}`);
      }
      for (const cmd of ["dispatch.ship", "shipment.correctTracking"]) {
        assert(portal.includes(`"${cmd}"`), `SupplierPortalPage must wire ${cmd}`);
      }
      assert(
        apiSrc.includes("/api/suppliers/") &&
          apiSrc.includes("/api/reports/supplier-reconciliation"),
        "api.ts must wire supplier API key rotation and reconciliation export",
      );
      for (const code of [
        "INVOICE_SELF_OPERATED_ONLY",
        "INVOICE_AMOUNT_STALE",
        "WECHAT_SHIPPING_NOT_CONFIGURED",
        "TRACKING_CORRECTION_LIMIT_REACHED",
      ]) {
        assert(apiSrc.includes(code), `api.ts must map negative error ${code}`);
      }
      for (const [name, src] of [
        ["PlatformFinancePage.tsx", finance],
        ["SuppliersPage.tsx", suppliers],
        ["SupplierPortalPage.tsx", portal],
      ]) {
        assert(!src.includes("style={{"), `${name} must not use inline style={{}}`);
      }
    },
  );
  await test(
    "C035",
    "小程序完整对接自营开票抬头/申请/PDF查看与包裹物流轨迹（含未配置降级）",
    async () => {
      const m = mockApi();
      for (const [code, keyword] of [
        ["INVOICE_SELF_OPERATED_ONLY", "自营"],
        ["SPECIAL_INVOICE_FIELDS_REQUIRED", "开户行"],
        ["LOGISTICS_TRACKING_NOT_CONFIGURED", "物流轨迹"],
        ["DROPSHIP_PICKUP_NOT_SUPPORTED", "代发"],
      ]) {
        const err = m.errors.fromResponse(422, {
          code,
          requestId: "req-" + code,
        });
        assert(
          err.message.includes(keyword),
          "expected keyword " + keyword + " for " + code + ", got " + err.message,
        );
      }

      // 1. Test pages/invoices/index.js (profile save/delete + PDF open)
      const invCmds = [];
      let openedPdf = "";
      const invoicesPage = mockPage(
        "invoices",
        {
          session: () => ({ userId: "buyer_1", token: "tok" }),
          requireLogin: () => true,
          all: async (view) => {
            if (view === "invoices") {
              return [
                {
                  id: "inv_ord_self",
                  orderId: "ord_self",
                  amountCents: 12800,
                  invoiceType: "NORMAL",
                  buyerKind: "ENTERPRISE",
                  title: "测试采购有限公司",
                  taxId: "91330100MA2ABCDE12",
                  state: "ISSUED",
                  invoiceNo: "24332000000123456789",
                  evidenceId: "ev_pdf_1",
                  issuedAt: "2026-11-22T10:00:00Z",
                },
              ];
            }
            if (view === "invoiceProfiles") {
              return [
                {
                  id: "invp_1",
                  invoiceType: "NORMAL",
                  buyerKind: "ENTERPRISE",
                  title: "测试采购有限公司",
                  taxId: "91330100MA2ABCDE12",
                  email: "fin@example.com",
                  state: "ACTIVE",
                },
                {
                  id: "invp_deleted",
                  invoiceType: "NORMAL",
                  buyerKind: "PERSONAL",
                  title: "旧抬头",
                  state: "DELETED",
                },
              ];
            }
            return [];
          },
          command: async (name, body) => {
            invCmds.push([name, body]);
            return { id: "ok" };
          },
          openEvidencePdf: async (evId) => {
            openedPdf = evId;
          },
        },
        {
          showModal: (o) => o.success && o.success({ confirm: true }),
          showToast: () => {},
        },
      );
      await invoicesPage.load();
      assert.equal(invoicesPage.data.records.length, 1);
      assert.equal(invoicesPage.data.records[0].amountText, "128.00");
      assert.equal(invoicesPage.data.profiles.length, 1);
      // Client-side guard blocks special invoice missing bank/address fields
      invoicesPage.openCreate();
      invoicesPage.pickInvoiceType({ currentTarget: { dataset: { value: "SPECIAL" } } });
      invoicesPage.onField({ currentTarget: { dataset: { field: "title" } }, detail: { value: "专票企业" } });
      invoicesPage.onField({ currentTarget: { dataset: { field: "taxId" } }, detail: { value: "91330100MA2ABCDE12" } });
      await invoicesPage.saveProfile();
      assert(invoicesPage.data.error.includes("开户行"));
      assert.equal(invCmds.length, 0);
      // Complete special fields and save
      invoicesPage.onField({ currentTarget: { dataset: { field: "bankName" } }, detail: { value: "工商银行杭州分行" } });
      invoicesPage.onField({ currentTarget: { dataset: { field: "bankAccount" } }, detail: { value: "6222000011112222" } });
      invoicesPage.onField({ currentTarget: { dataset: { field: "registerAddress" } }, detail: { value: "杭州市滨江区1号" } });
      invoicesPage.onField({ currentTarget: { dataset: { field: "registerPhone" } }, detail: { value: "0571-88886666" } });
      await invoicesPage.saveProfile();
      assert.equal(invCmds[0][0], "invoice.profileSave");
      assert.equal(invCmds[0][1].invoiceType, "SPECIAL");
      assert.equal(invCmds[0][1].buyerKind, "ENTERPRISE");
      await invoicesPage.deleteProfile({ currentTarget: { dataset: { id: "invp_1" } } });
      assert.equal(invCmds[1][0], "invoice.profileDelete");
      assert.equal(invCmds[1][1].profileId, "invp_1");
      await invoicesPage.openPdf({ currentTarget: { dataset: { evidenceId: "ev_pdf_1" } } });
      assert.equal(openedPdf, "ev_pdf_1");

      // 2. Test pages/order/index.js (invoice.request + tracking success & unconfigured degradation)
      const orderCmds = [];
      let trackingMode = "OK";
      const orderPage = mockPage(
        "order",
        {
          session: () => ({ userId: "buyer_1", token: "tok" }),
          requireLogin: () => true,
          request: async (url) => {
            if (url === "/api/health") {
              return {
                wechatPayments: false,
                wechatPaySimulator: true,
                wechatPayMode: "SIMULATOR",
                bankTransfer: false,
                logisticsTrackingConfigured: true,
              };
            }
            if (url === "/api/resources/orders/ord_self") {
              return {
                id: "ord_self",
                merchantId: "m_self",
                state: "ACTIVE",
                paymentState: "PAID",
                totalCents: 25600,
                lines: [{ lineId: "l1", title: "自营清仓批", quantity: 2, goodsCents: 25600 }],
                delivery: { method: "SHIP", receiver: "张三", phone: "13800000000", address: "杭州市西湖区" },
              };
            }
            if (url === "/api/shops/m_self") {
              return { merchantId: "m_self", sellerType: "SELF_OPERATED", shopName: "平台自营店" };
            }
            return {};
          },
          all: async (view) => {
            if (view === "shipments") {
              return [
                {
                  id: "ship_1",
                  orderId: "ord_self",
                  method: "SHIP",
                  state: "SHIPPED",
                  carrier: "顺丰速运",
                  trackingNo: "SF1234567890",
                  fulfillmentMode: "SUPPLIER_DROPSHIP",
                  trackingCorrectionCount: 1,
                  previousCarrier: "圆通",
                  previousTrackingNo: "YT0001",
                  quantities: { l1: 2 },
                },
              ];
            }
            if (view === "invoiceProfiles") {
              return [
                {
                  id: "invp_1",
                  invoiceType: "NORMAL",
                  buyerKind: "ENTERPRISE",
                  title: "测试采购有限公司",
                  taxId: "91330100MA2ABCDE12",
                  state: "ACTIVE",
                },
              ];
            }
            return [];
          },
          command: async (name, body) => {
            orderCmds.push([name, body]);
            return { id: "inv_ord_self", state: "REQUESTED" };
          },
          shipmentTracking: async (sid) => {
            assert.equal(sid, "ship_1");
            if (trackingMode === "UNCONFIGURED") {
              const e = new Error("当前环境暂未开通实时物流轨迹查询服务");
              e.code = "LOGISTICS_TRACKING_NOT_CONFIGURED";
              throw e;
            }
            return {
              provider: "KD100",
              carrierCode: "shunfeng",
              trackingNo: "SF1234567890",
              state: "IN_TRANSIT",
              fetchedAt: "2026-11-22T09:00:00Z",
              events: [
                {
                  time: "2026-11-22T08:30:00Z",
                  status: "IN_TRANSIT",
                  description: "快件已到达杭州转运中心",
                  location: "杭州市",
                },
              ],
            };
          },
        },
        { showToast: () => {} },
      );
      orderPage.onLoad({ id: "ord_self" });
      await orderPage.load();
      assert.equal(orderPage.data.merchantSellerType, "SELF_OPERATED");
      assert.equal(orderPage.data.shipments[0].isDropship, true);
      assert.equal(orderPage.data.shipments[0].hasCorrectedTracking, true);
      // Submit invoice request using saved profile
      orderPage.openInvoiceForm();
      assert.equal(orderPage.data.selectedProfileId, "invp_1");
      await orderPage.submitInvoiceRequest();
      assert.equal(orderCmds[0][0], "invoice.request");
      assert.deepEqual(orderCmds[0][1], { orderId: "ord_self", profileId: "invp_1" });
      // Tracking success
      await orderPage.loadTracking({ currentTarget: { dataset: { id: "ship_1" } } });
      assert.equal(orderPage.data.trackingByShipment.ship_1.error, "");
      assert.equal(orderPage.data.trackingByShipment.ship_1.events.length, 1);
      assert(orderPage.data.trackingByShipment.ship_1.events[0].description.includes("杭州转运中心"));
      // Tracking unconfigured degrades gracefully without breaking page error
      trackingMode = "UNCONFIGURED";
      await orderPage.loadTracking({ currentTarget: { dataset: { id: "ship_1" } } });
      assert(orderPage.data.trackingByShipment.ship_1.error.includes("未开通实时物流轨迹查询"));
      assert.equal(orderPage.data.error, "");
    },
  );
  await test(
    "C036",
    "PC/Web 1688买家商城默认免登录逛店、完整对接目录/进货单/门店自提/模拟支付/开票/议价真实契约且无CSP内联样式或生硬枚举泄露",
    () => {
      const sfDir = path.join(root, "clients/admin-web/src/pages/storefront");
      const requiredFiles = [
        "StorefrontApp.tsx",
        "StorefrontHeader.tsx",
        "CatalogGrid.tsx",
        "ProductDetailModal.tsx",
        "ShopView.tsx",
        "CartDrawer.tsx",
        "CheckoutModal.tsx",
        "BuyerCenterView.tsx",
        "storefrontApi.ts",
        "storefrontFormat.ts",
        "StorefrontIcons.tsx",
        "storefrontTypes.ts",
      ];
      for (const file of requiredFiles) {
        assert(
          fs.existsSync(path.join(sfDir, file)),
          `missing storefront module ${file}`,
        );
      }
      assert(
        fs.existsSync(path.join(root, "clients/admin-web/src/storefront.css")),
        "missing storefront.css",
      );

      const appSrc = fs.readFileSync(
        path.join(root, "clients/admin-web/src/App.tsx"),
        "utf8",
      );
      const buyerSrc = fs.readFileSync(
        path.join(root, "clients/admin-web/src/pages/Buyer.tsx"),
        "utf8",
      );
      const sfApiSrc = fs.readFileSync(
        path.join(sfDir, "storefrontApi.ts"),
        "utf8",
      );
      const detailSrc = fs.readFileSync(
        path.join(sfDir, "ProductDetailModal.tsx"),
        "utf8",
      );
      const checkoutSrc = fs.readFileSync(
        path.join(sfDir, "CheckoutModal.tsx"),
        "utf8",
      );
      const centerSrc = fs.readFileSync(
        path.join(sfDir, "BuyerCenterView.tsx"),
        "utf8",
      );

      // 1. 默认 /console/ 免登录进入 StorefrontApp，保留 #merchant/#supplier/#platform 工作台路由与 Buyer.tsx 兼容导出
      assert(appSrc.includes("<StorefrontApp"), "App.tsx must mount StorefrontApp");
      assert(appSrc.includes('"#market"'), "App.tsx must sync #market hash");
      assert(appSrc.includes('"#merchant"') && appSrc.includes('"#platform"') && appSrc.includes('"#supplier"'));
      for (const exp of ["export function LiveLogin", "export function LiveOnboarding", "export function BuyerApp"]) {
        assert(buyerSrc.includes(exp), `Buyer.tsx must keep backward-compatible ${exp}`);
      }

      // 2. 真实契约与命令全链路接线
      for (const route of [
        "/api/catalog",
        "/api/shops/",
        "/api/cart",
        "/api/media/",
        "/api/order-media/",
        "/api/pickup-code/",
        "/api/shipments/",
        "/api/wechat/prepay",
        "/api/wechat/simulator/pay",
      ]) {
        assert(sfApiSrc.includes(route), `storefrontApi.ts must wire ${route}`);
      }
      for (const cmd of [
        "cart.change",
        "checkout.preview",
        "order.place",
        "payment.create",
        "payment.voucher",
        "order.cancel",
        "shipment.receive",
        "quotation.request",
        "quotation.accept",
        "appointment.request",
        "aftersales.open",
        "invoice.profileSave",
        "invoice.request",
      ]) {
        assert(sfApiSrc.includes(`"${cmd}"`), `storefrontApi.ts must wire command ${cmd}`);
      }

      // 3. 诚实标注模拟支付、负向错误中文映射、清仓清单不暴露内部 assetRef、旧版微信阻断文案已移除
      assert(
        checkoutSrc.includes("演示免扣款") && checkoutSrc.includes("不产生真实扣款"),
        "CheckoutModal must clearly label simulated WeChat payment as demo/non-charging",
      );
      assert(!detailSrc.includes("asset.assetRef"), "ProductDetailModal must not expose raw assetRef");
      assert(detailSrc.includes("supportsPickup(detail)"), "ProductDetailModal must gate pickup points by supportsPickup");
      assert(centerSrc.includes("接受报价并下单"), "BuyerCenterView must support 1-click quote accept & order");
      assert(!buyerSrc.includes("（{cat.code}）"), "Buyer.tsx must not display raw English category code in parentheses");
      assert(!buyerSrc.includes("买家采购请使用微信小程序"), "Buyer.tsx must remove obsolete mini-program-only blocker");
      for (const negCode of [
        "BELOW_MINIMUM",
        "INVALID_PURCHASE_STEP",
        "PICKUP_POINT_REQUIRED",
        "INVOICE_SELF_OPERATED_ONLY",
        "CHECKOUT_QUOTE_EXPIRED",
      ]) {
        assert(sfApiSrc.includes(negCode), `storefrontApi.ts must map negative code ${negCode}`);
      }

      // 4. 严格 CSP 门禁：所有新增商城文件与 Buyer.tsx 严禁任何内联 style={{}} / style={}
      for (const file of requiredFiles) {
        const src = fs.readFileSync(path.join(sfDir, file), "utf8");
        assert(!src.includes("style={{"), `${file} must not use inline style={{}}`);
        assert(!/\bstyle=\{/.test(src), `${file} must not use inline style={}`);
      }
      assert(!buyerSrc.includes("style={{"), "Buyer.tsx must not use inline style={{}}");
      assert(!/\bstyle=\{/.test(buyerSrc), "Buyer.tsx must not use inline style={}");
    },
  );
  await test(
    "C037",
    "管理端完成产品化升级：真实商品与订单缩略图、商家实时统计聚合、快捷搜索与商城入口、极简发布核销且零晦涩术语与零内联样式",
    () => {
      const readWeb = (rel) =>
        fs.readFileSync(path.join(root, "clients/admin-web/src", rel), "utf8");
      const apiSrc = readWeb("services/api.ts");
      const appSrc = readWeb("App.tsx");
      const uiSrc = readWeb("components/ui.tsx");
      const thumbSrc = readWeb("components/ProductThumb.tsx");
      const mpVisualSrc = readWeb("components/MerchantProductVisual.tsx");
      const supplierShellSrc = readWeb("components/SupplierShell.tsx");
      const dashSrc = readWeb("pages/Dashboards.tsx");
      const mgmtSrc = readWeb("pages/Management.tsx");
      const prodSrc = readWeb("pages/Products.tsx");
      const financeSrc = readWeb("pages/PlatformFinancePage.tsx");
      const portalSrc = readWeb("pages/SupplierPortalPage.tsx");
      const mDashSrc = readWeb("pages/merchant/MerchantDashboardPage.tsx");
      const offersSrc = readWeb("pages/merchant/OffersPage.tsx");
      const lotsSrc = readWeb("pages/merchant/ClearanceLotsPage.tsx");
      const shipSrc = readWeb("pages/merchant/ShippingPage.tsx");
      const storeSrc = readWeb("pages/merchant/StoreSettingsPage.tsx");
      const inqSrc = readWeb("pages/merchant/InquiriesPage.tsx");
      const mAfSrc = readWeb("pages/merchant/MerchantAfterSalesPage.tsx");
      const supSrc = readWeb("pages/merchant/SuppliersPage.tsx");

      assert(
        apiSrc.includes("/api/media/") &&
          apiSrc.includes("/api/order-media/") &&
          apiSrc.includes("formatBuyerContact"),
        "api.ts must populate real product/order media URLs and humanized buyer contacts",
      );
      assert(
        thumbSrc.includes("<img") && mpVisualSrc.includes("<img"),
        "ProductThumb and MerchantProductVisual must render real <img> thumbnails with fallback",
      );
      assert(
        appSrc.includes("enrichedMerchants") &&
          appSrc.includes("publishedProducts") &&
          appSrc.includes("paidOrderCount"),
        "App.tsx must aggregate live merchant product counts and paid GMV",
      );
      assert(
        dashSrc.includes("PlatformComboChart") &&
          dashSrc.includes("platform-combo-chart"),
        "PlatformDashboard must render real 7d/30d SVG combo chart",
      );
      assert(
        uiSrc.includes("QuickSearchBar") &&
          uiSrc.includes('href="#market"') &&
          supplierShellSrc.includes('href="#market"') &&
          portalSrc.includes('href="#market"'),
        "Platform, Merchant, and Supplier headers must expose QuickSearchBar and #market storefront jump",
      );
      assert(
        offersSrc.includes("showCustomCodes") &&
          offersSrc.includes("WHOLESALE_UNIT_PILLS") &&
          lotsSrc.includes("CONDITION_OPTIONS") &&
          !lotsSrc.includes('placeholder="资产编号 assetRef"'),
        "Wholesale and Clearance publish drawers must auto-generate codes and eliminate manual assetRef inputs",
      );
      assert(
        shipSrc.includes("备妥通知自提") &&
          shipSrc.includes("inline-pickup-verify") &&
          shipSrc.includes('aria-label="列表快捷提货码输入"') &&
          shipSrc.includes("核对交付数量") &&
          shipSrc.includes("onClick={() => void handleStationConfirmHandover()}") &&
          shipSrc.includes("确认当面交付并核销"),
        "ShippingPage must provide pickup ready notification, inline code lookup and explicit handover confirmation",
      );

      const ownedBackofficeFiles = [
        ["ui.tsx", uiSrc],
        ["ProductThumb.tsx", thumbSrc],
        ["MerchantProductVisual.tsx", mpVisualSrc],
        ["SupplierShell.tsx", supplierShellSrc],
        ["Dashboards.tsx", dashSrc],
        ["Management.tsx", mgmtSrc],
        ["Products.tsx", prodSrc],
        ["PlatformFinancePage.tsx", financeSrc],
        ["SupplierPortalPage.tsx", portalSrc],
        ["MerchantDashboardPage.tsx", mDashSrc],
        ["OffersPage.tsx", offersSrc],
        ["ClearanceLotsPage.tsx", lotsSrc],
        ["ShippingPage.tsx", shipSrc],
        ["StoreSettingsPage.tsx", storeSrc],
        ["InquiriesPage.tsx", inqSrc],
        ["MerchantAfterSalesPage.tsx", mAfSrc],
        ["SuppliersPage.tsx", supSrc],
        ["constants/domainLabels.ts", readWeb("constants/domainLabels.ts")],
        ...listWebDirFiles("pages/management"),
        ...listWebDirFiles("pages/finance"),
      ];
      const forbiddenJargon = [
        "将在后续步骤提供",
        "需要帮助？",
        "当前接口尚未提供按日时间序列",
        "实时经营数据来自服务端聚合看板",
        "整批买断 TAKE_ALL",
        "按件清仓 PIECE",
      ];
      for (const [name, src] of ownedBackofficeFiles) {
        assert(!src.includes("style={{"), `${name} must not use inline style={{}}`);
        for (const phrase of forbiddenJargon) {
          assert(
            !src.includes(phrase),
            `${name} must not contain obsolete placeholder/jargon "${phrase}"`,
          );
        }
      }
    },
  );
  await test(
    "C038",
    "管理端大页面已完成按领域子模块拆分与共享枚举字典收敛（单文件行数门禁）",
    () => {
      const mgmtLines = fs
        .readFileSync(path.join(webSrcRoot, "pages/Management.tsx"), "utf8")
        .split(/\r?\n/).length;
      const finLines = fs
        .readFileSync(
          path.join(webSrcRoot, "pages/PlatformFinancePage.tsx"),
          "utf8",
        )
        .split(/\r?\n/).length;
      assert(
        mgmtLines <= 50,
        `Management.tsx barrel should be <=50 lines, got ${mgmtLines}`,
      );
      assert(
        finLines <= 600,
        `PlatformFinancePage.tsx coordinator should be <=600 lines, got ${finLines}`,
      );
      const mgmtSubFiles = listWebDirFiles("pages/management");
      const finSubFiles = listWebDirFiles("pages/finance");
      assert.strictEqual(mgmtSubFiles.length, 7, "expected 7 management sub-pages");
      assert.strictEqual(finSubFiles.length, 5, "expected 5 finance sub-sections");
      for (const [subRel, text] of [...mgmtSubFiles, ...finSubFiles]) {
        const lineCount = text.split(/\r?\n/).length;
        assert(
          lineCount <= 1000,
          `${subRel} should stay <=1000 lines for parallel Agent safety, got ${lineCount}`,
        );
      }
      const labelsSrc = fs.readFileSync(
        path.join(webSrcRoot, "constants/domainLabels.ts"),
        "utf8",
      );
      for (const sym of [
        "PAYMENT_STATE_LABEL",
        "AFTERSALES_RAW_LABEL",
        "ACTOR_ROLE_LABEL",
        "ROLE_CODE_LABEL",
        "INVOICE_STATE_LABEL",
        "WECHAT_SHIPPING_SYNC_STATE_LABEL",
      ]) {
        assert(
          labelsSrc.includes(`export const ${sym}`),
          `domainLabels.ts must export ${sym}`,
        );
      }
    },
  );
  await test(
    "C039",
    "四端商业化深度体验门禁：全页面多规格矩阵、代发发布修订闭环、专票/关单口径修正、全站零内联样式与小程序微信原生地址抬头导入",
    () => {
      const readWeb = (rel) =>
        fs.readFileSync(path.join(webSrcRoot, rel), "utf8");

      // 1. 扫描整个 clients/admin-web/src 下全部源码（除 generated 外），强制 0 处内联 style={{ 与 0 处 window.confirm/prompt/alert
      const walkWeb = (dir) =>
        fs
          .readdirSync(dir, { withFileTypes: true })
          .flatMap((entry) =>
            entry.isDirectory()
              ? walkWeb(path.join(dir, entry.name))
              : [path.join(dir, entry.name)],
          );
      for (const file of walkWeb(webSrcRoot).filter(
        (f) => /\.[jt]sx?$/.test(f) && !f.includes("generated"),
      )) {
        const rel = path.relative(webSrcRoot, file);
        const src = fs.readFileSync(file, "utf8");
        assert(!src.includes("style={{"), `${rel} must not use inline style={{}}`);
        assert(!/\bwindow\.(?:confirm|prompt|alert)\s*\(/.test(src), `${rel} must not use native browser confirm/prompt/alert`);
      }

      // 2. U1 PC 商城：全页面详情、多规格批量采购矩阵、用户隔离地址簿、看货预约闭环
      const sfApp = readWeb("pages/storefront/StorefrontApp.tsx");
      const sfDetail = readWeb("pages/storefront/ProductDetailModal.tsx");
      const sfCheckout = readWeb("pages/storefront/CheckoutModal.tsx");
      const sfCenter = readWeb("pages/storefront/BuyerCenterView.tsx");
      assert(sfApp.includes('"product"'), "StorefrontApp must support full-page product view");
      assert(sfDetail.includes("siblingSkus"), "ProductDetailModal must wire multi-SKU sibling matrix");
      assert(!sfCheckout.includes("13857108800") || sfCheckout.includes("liveMode"), "CheckoutModal must not hardcode global phone into real user sessions");
      assert(sfCenter.includes("appointments"), "BuyerCenterView must wire buyer viewing appointments");

      // 3. U2 商家与代发工作台：PARTIALLY_SHIPPED 解锁、wholesale.revise 与代发履约选择器、多图上传预览
      const mApi = readWeb("pages/merchant/merchantApi.ts");
      const portal = readWeb("pages/SupplierPortalPage.tsx");
      const suppliers = readWeb("pages/merchant/SuppliersPage.tsx");
      assert(mApi.includes('"wholesale.revise"'), "merchantApi.ts must wire wholesale.revise");
      assert(portal.includes("PARTIALLY_SHIPPED") && suppliers.includes("PARTIALLY_SHIPPED"), "SupplierPortalPage and SuppliersPage must handle PARTIALLY_SHIPPED");
      assert(
        fs.existsSync(path.join(webSrcRoot, "pages/merchant/FulfillmentModeFields.tsx")) &&
          fs.existsSync(path.join(webSrcRoot, "pages/merchant/ProductGalleryUploader.tsx")),
        "Merchant pages must include FulfillmentModeFields and ProductGalleryUploader",
      );

      // 4. U3 平台与财务中台：增值税专票 SPECIAL 识别、未付关单「已关闭」口径、证照水单全屏灯箱与审计运行中心
      const apiSrc = readWeb("services/api.ts");
      const invSec = readWeb("pages/finance/InvoicesSection.tsx");
      const settingsSrc = readWeb("pages/management/SettingsPage.tsx");
      assert(apiSrc.includes('"已关闭"'), "api.ts mapOrder must map unpaid cancelled/closed orders to 已关闭");
      assert(invSec.includes('"SPECIAL"'), "InvoicesSection must recognize backend SPECIAL VAT invoices");
      assert(
        fs.existsSync(path.join(webSrcRoot, "components/Overlays.tsx")),
        "Shared Overlays.tsx (Drawer/ImageLightbox/EvidenceImage/Popconfirm) must exist",
      );
      assert(settingsSrc.includes("loadAuditLogs") && settingsSrc.includes("runSystemJobs"), "SettingsPage must wire platform audit logs and job scheduler");

      // 5. U4 微信小程序：隐藏常规校验英文追踪号、接入微信收货地址与发票抬头、补齐看货预约视图
      const stateWxml = fs.readFileSync(path.join(mini, "templates/state.wxml"), "utf8");
      const mpCheckout = fs.readFileSync(path.join(mini, "pages/checkout/index.js"), "utf8");
      const mpInvoices = fs.readFileSync(path.join(mini, "pages/invoices/index.js"), "utf8");
      const mpQuotes = fs.readFileSync(path.join(mini, "pages/quotes/index.js"), "utf8");
      assert(!stateWxml.includes("服务参考号："), "templates/state.wxml must not expose raw errorRef trace codes to buyers");
      assert(mpCheckout.includes("chooseAddress"), "mini-program checkout must support wx.chooseAddress");
      assert(mpInvoices.includes("chooseInvoiceTitle"), "mini-program invoices must support wx.chooseInvoiceTitle");
      assert(mpQuotes.includes("appointments"), "mini-program quotes page must wire viewing appointments");
    },
  );
  await test(
    "C040",
    "双向命令全量覆盖门禁与小程序原子加购/事务清车/改价二次确认行为校验",
    async () => {
      // 1. 双向命令覆盖门禁：后端注册表 70 个命令除历史兼容别名 merchant.member（已被 role.binding 替代）外，必须在四端手写业务源码中真实接入
      const cmdRegistry = JSON.parse(
        fs.readFileSync(path.join(root, "docs/api/command-registry.json"), "utf8"),
      );
      const walkHandwritten = (dir, exts) =>
        fs
          .readdirSync(dir, { withFileTypes: true })
          .flatMap((entry) => {
            if (entry.name === "generated" || entry.name === "node_modules" || entry.name === "dist") {
              return [];
            }
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) return walkHandwritten(full, exts);
            return exts.some((ext) => entry.name.endsWith(ext)) ? [full] : [];
          });
      const allClientSrc = [
        ...walkHandwritten(webSrcRoot, [".ts", ".tsx"]),
        ...walkHandwritten(mini, [".js"]),
      ]
        .map((f) => fs.readFileSync(f, "utf8"))
        .join("\n");
      const documentedLegacyAliases = new Set(["merchant.member"]);
      const unwired = Object.keys(cmdRegistry).filter(
        (cmd) =>
          !documentedLegacyAliases.has(cmd) &&
          !allClientSrc.includes(`"${cmd}"`) &&
          !allClientSrc.includes(`'${cmd}'`),
      );
      assert.deepStrictEqual(
        unwired,
        [],
        `后端命令注册表存在未接入前端UI的孤儿命令: ${unwired.join(", ")}`,
      );

      // 2. 小程序详情页加购走 cart.batchChange 增量 delta（不覆盖原车内件数）
      const batchCalls = [];
      const detailPage = mockPage("detail", {
        request: async (url) => {
          if (url === "/api/catalog/lst_mp_1") {
            return {
              id: "lst_mp_1",
              scene: "WHOLESALE",
              title: "加厚封箱胶带",
              merchantId: "mer_1",
              merchantName: "自营仓",
              sellerType: "SELF_OPERATED",
              unit: "箱",
              minOrderQty: 2,
              purchaseStep: 1,
              priceCents: 2000,
              available: 50,
              tiers: [{ threshold: 1, unitPriceCents: 2000 }],
              deliveryMethods: ["SHIP"],
              images: [],
            };
          }
          return { items: [] };
        },
        command: async (name, body) => {
          if (name === "cart.batchChange") {
            batchCalls.push(JSON.parse(JSON.stringify(body)));
            return { version: 2, items: [{ listingId: "lst_mp_1", quantity: 8, selected: true }] };
          }
          return {};
        },
      });
      detailPage.onLoad({ id: "lst_mp_1" });
      await detailPage.load("lst_mp_1");
      detailPage.setData({ qty: 3 });
      await detailPage.add();
      assert.strictEqual(batchCalls.length, 1);
      assert.strictEqual(batchCalls[0].items[0].delta, 3);

      // 3. 小程序结算页携带 fromCart 并在重核价金额变化时阻断自动提交、要求买家二次确认
      let previewSeq = 0;
      let placeCount = 0;
      const mpCheckoutPage = mockPage("checkout", {
        request: async (url) => {
          if (url === "/api/catalog/lst_mp_1") {
            return {
              id: "lst_mp_1",
              scene: "WHOLESALE",
              title: "加厚封箱胶带",
              merchantId: "mer_1",
              merchantName: "自营仓",
              sellerType: "SELF_OPERATED",
              deliveryMethods: ["SHIP"],
              tiers: [{ threshold: 1, unitPriceCents: 2000 }],
              priceCents: 2000,
            };
          }
          if (url === "/api/shops/mer_1" || url === "/api/catalog/shops/mer_1") {
            return {
              merchantId: "mer_1",
              legalName: "浙江易富路自营供应链有限公司",
              shopName: "自营仓",
              sellerType: "SELF_OPERATED",
              pickupPoints: [],
            };
          }
          return { items: [] };
        },
        command: async (name, body) => {
          if (name === "checkout.preview") {
            assert.strictEqual(body.fromCart, true, "购物车进入结算须携带 fromCart: true");
            previewSeq += 1;
            const goods = previewSeq === 1 ? 4000 : 5000;
            return {
              id: `quo_${previewSeq}`,
              goodsCents: goods,
              freightCents: 600,
              totalCents: goods + 600,
              expiresAt: "2027-02-01T12:00:00Z",
              lines: [{ listingId: "lst_mp_1", title: "加厚封箱胶带", quantity: 2, goodsCents: goods }],
              pricingBreakdown: [],
            };
          }
          if (name === "order.place") {
            if (previewSeq === 1) {
              const err = new Error("CHECKOUT_CHANGED_REPREVIEW");
              err.code = "CHECKOUT_CHANGED_REPREVIEW";
              throw err;
            }
            placeCount += 1;
            return { id: "ord_mp_ok" };
          }
          return {};
        },
      });
      mpCheckoutPage._storage.set("market.checkout.selections", [
        { listingId: "lst_mp_1", quantity: 2, quotationId: "" },
      ]);
      mpCheckoutPage._storage.set("market.checkout.fromCart", true);
      mpCheckoutPage.onLoad({});
      await new Promise((r) => setTimeout(r, 20));
      mpCheckoutPage.setData({
        receiver: "林采购",
        phone: "13800001111",
        address: "杭州市萧山区1号",
      });
      await mpCheckoutPage.preview();
      assert.strictEqual(mpCheckoutPage.data.quote.totalCents, 4600);
      await mpCheckoutPage.submit();
      assert.strictEqual(placeCount, 0, "价格变动时第1次点击不得直接创建订单");
      assert(Boolean(mpCheckoutPage.data.priceDiffNotice), "必须设置 priceDiffNotice 提示买家确认新价");
      await mpCheckoutPage.submit();
      assert.strictEqual(placeCount, 1, "买家二次点击确认后方可提交新价格订单");
    },
  );
  await test(
    "C041",
    "P0 mini-program upload storage cap, orderId query filter, PII logout isolation, and storefront idempotency",
    async () => {
      // 1. Mini-program command() must NOT serialize huge base64 payloads into wx.setStorageSync, and prunes expired pending entries
      const m = mockApi();
      m.api.setSession({ token: "tok_p0", userId: "usr_p0" });
      const bigBase64 = "A".repeat(1_800_000);
      const pendingKey = "market.pending.v2.usr_p0";
      const stale = Array.from({ length: 60 }, (_, i) => ({
        scope: "old_" + i,
        name: "order.cancel",
        fingerprint: "{}",
        key: "k_" + i,
        createdAt: Date.now() - 31 * 60 * 1000,
      }));
      m.storage.set(pendingKey, stale);
      let storedDuringUpload = null;
      m.responses.push((r) => {
        storedDuringUpload = JSON.stringify(m.storage.get(pendingKey) || []);
        r.success({ statusCode: 200, data: { data: { id: "file_p0_1" } } });
      });
      const uploaded = await m.api.command(
        "evidence.upload",
        { mediaType: "image/png", base64: bigBase64, purpose: "PAYMENT" },
        "upload.p0",
      );
      assert.strictEqual(uploaded.id, "file_p0_1");
      assert(
        storedDuringUpload && storedDuringUpload.length < 2000,
        "evidence.upload pending storage must not contain raw multi-MB base64",
      );

      // 2. clearSession() must wipe legacy contact, checkout selections, and search history
      m.storage.set("market.checkout.contact", { receiver: "张三", phone: "13800001111" });
      m.storage.set("market.checkout.selections", [{ listingId: "lst_1", quantity: 1 }]);
      m.storage.set("market.checkout.fromCart", true);
      m.storage.set("market.search.history", ["货架"]);
      m.api.clearSession();
      assert.strictEqual(m.storage.has("market.checkout.contact"), false);
      assert.strictEqual(m.storage.has("market.checkout.selections"), false);
      assert.strictEqual(m.storage.has("market.checkout.fromCart"), false);
      assert.strictEqual(m.storage.has("market.search.history"), false);

      // 3. Mini-program order detail must pass orderId filter to /api/query and guard null session in historyImage
      const allCalls = [];
      let toastTitle = "";
      let queryCount = 0;
      const orderPage = mockPage(
        "order",
        {
          session: () => null,
          loginRequired: () => {
            const e = new Error("请先登录");
            e.code = "LOGIN_REQUIRED";
            e.status = 401;
            return e;
          },
          request: async (url) => {
            if (url === "/api/resources/orders/ord_p0_1") {
              return {
                id: "ord_p0_1",
                state: "PENDING_PAYMENT",
                paymentState: "UNPAID",
                merchantId: "mer_1",
                totalCents: 1000,
                goodsCents: 1000,
                freightCents: 0,
                lines: [],
                delivery: { method: "SHIP", receiver: "A", phone: "13800000000", address: "addr" },
                refundBudget: { held: 0, refunded: 0 },
                shipped: {},
                received: {},
              };
            }
            if (url === "/api/health") return { liveMode: false, wechatPayMode: "WECHAT_V3" };
            if (url === "/api/wechat/prepay") {
              return { timeStamp: "1", nonceStr: "n", packageValue: "p", signType: "RSA", paySign: "s" };
            }
            if (url === "/api/wechat/query") {
              queryCount += 1;
              return {};
            }
            return {};
          },
          all: async (view, extra) => {
            allCalls.push({ view, extra });
            return [];
          },
          command: async (name) => {
            if (name === "payment.create") return { id: "pay_ord_p0_1", channel: "WECHAT", state: "PENDING" };
            return {};
          },
        },
        {
          requestPayment: (opts) => opts.fail({ errMsg: "requestPayment:fail cancel" }),
          showToast: (opts) => {
            toastTitle = opts.title || "";
          },
        },
      );
      orderPage.onLoad({ id: "ord_p0_1" });
      await orderPage.load();
      for (const view of ["shipments", "payments", "aftersales", "invoices"]) {
        const hit = allCalls.find((c) => c.view === view);
        assert(
          hit && hit.extra && hit.extra.orderId === "ord_p0_1",
          `order detail must filter ${view} by orderId`,
        );
      }
      await orderPage.pay();
      assert.strictEqual(queryCount, 1, "cancelled wx.requestPayment must still reconcile via /api/wechat/query");
      assert.strictEqual(orderPage.data.error, "", "cancelled wx.requestPayment must not show red error banner");
      assert.strictEqual(toastTitle, "已取消支付");
      await orderPage.historyImage({ currentTarget: { dataset: { id: "img_1" } } });
      assert(orderPage.data.error.includes("请先登录"), "historyImage must guard null session");

      // 4. Mini-program checkout contact draft must be scoped by userId and hydrate on onShow after post-load login
      let lateSession = null;
      const checkoutP0 = mockPage("checkout", {
        session: () => lateSession,
        requireLogin: () => Boolean(lateSession),
      });
      checkoutP0._storage.set("market.checkout.contact.usr_iso_a", {
        receiver: "李采购",
        phone: "13900002222",
        address: "宁波市1号",
      });
      checkoutP0.onLoad({});
      assert.strictEqual(checkoutP0.data.receiver, "", "unauthenticated onLoad must not load another user's contact");
      lateSession = { userId: "usr_iso_a", token: "tok_a" };
      checkoutP0.onShow();
      assert.strictEqual(checkoutP0.data.receiver, "李采购", "onShow after login must hydrate user-scoped contact");
      checkoutP0.input({ currentTarget: { dataset: { field: "receiver" } }, detail: { value: "李采购" } });
      assert.strictEqual(
        checkoutP0._storage.has("market.checkout.contact"),
        false,
        "must not write unscoped market.checkout.contact",
      );

      // 5. Web unified httpKernel/storefrontApi idempotency map + session reset, CheckoutModal ref lock, and services/api.ts translations
      const sfApiSrc = fs.readFileSync(path.join(webSrcRoot, "pages/storefront/storefrontApi.ts"), "utf8");
      const checkoutSrc = fs.readFileSync(path.join(webSrcRoot, "pages/storefront/CheckoutModal.tsx"), "utf8");
      const svcApiSrc = fs.readFileSync(path.join(webSrcRoot, "services/api.ts"), "utf8");
      const kernelPath = path.join(webSrcRoot, "services/httpKernel.ts");
      const kernelSrc = fs.existsSync(kernelPath) ? fs.readFileSync(kernelPath, "utf8") : "";
      assert(
        sfApiSrc.includes("pendingStorefrontCommandKeys") ||
          (sfApiSrc.includes("executeIdempotentPost") && kernelSrc.includes("acquirePendingCommandKey")),
        "storefrontApi must deduplicate pending Idempotency-Key",
      );
      assert(
        sfApiSrc.includes("registerSessionResetListener") ||
          kernelSrc.includes("registerSessionGuardResetListener"),
        "storefrontApi/httpKernel must clear pending keys on session reset",
      );
      assert(checkoutSrc.includes("submittingRef"), "CheckoutModal must guard submit re-entrancy with ref");
      assert(
        svcApiSrc.includes("generateIdemKey") || kernelSrc.includes("generateIdempotencyKey"),
        "services/api.ts or httpKernel.ts must provide non-HTTPS randomUUID fallback",
      );
      for (const code of [
        "PRIVILEGE_ESCALATION_FORBIDDEN",
        "SELF_ROLE_BINDING_FORBIDDEN",
        "PRESET_ROLE_IMMUTABLE",
        "LAST_ADMIN_CANNOT_BE_REMOVED",
        "REFUND_APPROVAL_REQUIRED",
        "REFUND_NOT_REQUESTED",
      ]) {
        assert(svcApiSrc.includes(code), `services/api.ts must translate ${code}`);
      }
    },
  );
  await test(
    "C042",
    "Degraded 503 /api/health preserves capability flags in mini-program and admin-web without blocking order detail",
    async () => {
      const m = mockApi();
      m.responses.push((r) =>
        r.success({
          statusCode: 503,
          data: {
            requestId: "req_deg_1",
            data: {
              status: "DOWN",
              storageStatus: "UP",
              diskStatus: "DOWN",
              schedulerStatus: "UP",
              liveMode: false,
              wechatPaySimulator: true,
              wechatPayMode: "SIMULATOR",
            },
          },
        }),
      );
      const degradedHealth = await m.api.request("/api/health");
      assert.strictEqual(degradedHealth.status, "DOWN");
      assert.strictEqual(degradedHealth.wechatPayMode, "SIMULATOR");

      const orderDegPage = mockPage("order", {
        session: () => ({ token: "tok_deg", userId: "usr_deg" }),
        request: async (url) => {
          if (url === "/api/health") throw new Error("502 Bad Gateway");
          if (url === "/api/resources/orders/ord_deg_1") {
            return {
              id: "ord_deg_1",
              state: "ACTIVE",
              paymentState: "PENDING",
              merchantId: "mer_1",
              totalCents: 1000,
              goodsCents: 1000,
              freightCents: 0,
              lines: [],
              delivery: { method: "SHIP", receiver: "A", phone: "13800000000", address: "addr" },
              refundBudget: { held: 0, refunded: 0 },
              shipped: {},
              received: {},
            };
          }
          return {};
        },
        all: async () => [],
      });
      orderDegPage.onLoad({ id: "ord_deg_1" });
      await orderDegPage.load();
      assert.strictEqual(orderDegPage.data.order.id, "ord_deg_1");
      assert.strictEqual(orderDegPage.data.error, "");

      const svcApiSrc = fs.readFileSync(path.join(webSrcRoot, "services/api.ts"), "utf8");
      const kernelPath = path.join(webSrcRoot, "services/httpKernel.ts");
      const kernelSrc = fs.existsSync(kernelPath) ? fs.readFileSync(kernelPath, "utf8") : "";
      assert(
        svcApiSrc.includes("response.status === 503") ||
          (svcApiSrc.includes("allowStatus503Health: true") && kernelSrc.includes("response.status === 503")),
        "admin-web services/api.ts health() must decode 503 HealthStatus payload",
      );
    },
  );
  await test(
    "C043",
    "PR55 小程序隐私授权闭环、账号自助注销门禁、Mode-A PC商城开关重定向与 Vite React.lazy 按工作区拆包校验",
    async () => {
      // 1. Mini-program App privacy hook & pages/privacy/index authorization resolution
      let appDef = null;
      let privacyHook = null;
      const appNavs = [];
      vm.runInNewContext(fs.readFileSync(path.join(mini, "app.js"), "utf8"), {
        App: (d) => {
          appDef = d;
        },
        wx: {
          onNeedPrivacyAuthorization: (cb) => {
            privacyHook = cb;
          },
          navigateTo: (o) => {
            appNavs.push(o.url);
          },
        },
        encodeURIComponent,
      });
      assert(appDef && typeof appDef.onLaunch === "function");
      appDef.onLaunch();
      assert(typeof privacyHook === "function", "app.js must register wx.onNeedPrivacyAuthorization");
      let resolvedPayload = null;
      let secondResolvedPayload = null;
      privacyHook((payload) => {
        resolvedPayload = payload;
      }, { referrer: "chooseAddress" });
      // Duplicate privacy trigger while privacyOpen === true must queue resolver without duplicate navigateTo
      privacyHook((payload) => {
        secondResolvedPayload = payload;
      }, { referrer: "chooseMedia" });
      assert.strictEqual(
        appNavs.length,
        1,
        "concurrent privacy triggers must only push /pages/privacy/index once",
      );
      assert(
        appNavs[0].startsWith("/pages/privacy/index?pending=1"),
        "privacy trigger must navigate to /pages/privacy/index?pending=1",
      );
      appDef.resolvePrivacy(true, "agree-privacy-btn");
      assert.deepStrictEqual(JSON.parse(JSON.stringify(resolvedPayload)), {
        buttonId: "agree-privacy-btn",
        event: "agree",
      });
      assert.deepStrictEqual(JSON.parse(JSON.stringify(secondResolvedPayload)), {
        buttonId: "agree-privacy-btn",
        event: "agree",
      });

      const privacyWxml = fs.readFileSync(
        path.join(mini, "pages/privacy/index.wxml"),
        "utf8",
      );
      assert(
        privacyWxml.includes('open-type="agreePrivacyAuthorization"') &&
          !privacyWxml.includes('bindtap="agreePrivacy"'),
        "agreePrivacyAuthorization button must not bind duplicate bindtap",
      );

      let contractOpened = false;
      const privacyPage = mockPage(
        "privacy",
        {},
        {
          openPrivacyContract: () => {
            contractOpened = true;
          },
        },
      );
      privacyPage.onLoad({ pending: "1", referrer: "chooseAddress" });
      assert.strictEqual(privacyPage.data.pending, true);
      privacyPage.openOfficialContract();
      assert.strictEqual(contractOpened, true);
      privacyPage.agreePrivacy();
      privacyPage.agreePrivacy(); // idempotent guard prevents double navigateBack
      assert.strictEqual(
        privacyPage._navCalls.filter((c) => c.type === "navigateBack").length,
        1,
        "agreePrivacy must only call wx.navigateBack once",
      );
      assert.strictEqual(privacyPage.data.pending, false);

      // Swipe-back / top-left Back onUnload resolves pending privacy queue as disagree
      let swipeDisagreed = null;
      privacyHook((payload) => {
        swipeDisagreed = payload;
      }, { referrer: "chooseAddress" });
      let unloadDef = null;
      vm.runInNewContext(
        fs.readFileSync(path.join(mini, "pages/privacy/index.js"), "utf8"),
        {
          Page: (p) => {
            unloadDef = p;
          },
          require: () => ({ go: () => {} }),
          getApp: () => appDef,
          wx: { navigateBack: () => {} },
          String,
          Boolean,
          Array,
        },
      );
      const swipePage = Object.assign({}, unloadDef, {
        data: Object.assign({}, unloadDef.data),
        setData(p) {
          Object.assign(this.data, p);
        },
      });
      swipePage.onLoad({ pending: "1", referrer: "chooseAddress" });
      swipePage.onUnload();
      assert.deepStrictEqual(JSON.parse(JSON.stringify(swipeDisagreed)), {
        event: "disagree",
      });
      assert.strictEqual(appDef.globalData.privacyOpen, false);

      // Read-only visit to pages/privacy/index must NOT lock privacyOpen=true, and openAccount uses redirect:true
      let lastGoArgs = null;
      let readOnlyDef = null;
      vm.runInNewContext(
        fs.readFileSync(path.join(mini, "pages/privacy/index.js"), "utf8"),
        {
          Page: (p) => {
            readOnlyDef = p;
          },
          require: () => ({
            go: (u, opts) => {
              lastGoArgs = [u, opts];
            },
          }),
          getApp: () => appDef,
          wx: { navigateBack: () => {} },
          String,
          Boolean,
          Array,
        },
      );
      const readOnlyPage = Object.assign({}, readOnlyDef, {
        data: Object.assign({}, readOnlyDef.data),
        setData(p) {
          Object.assign(this.data, p);
        },
      });
      readOnlyPage.onLoad({});
      assert.strictEqual(readOnlyPage.data.pending, false);
      assert.strictEqual(
        appDef.globalData.privacyOpen,
        false,
        "read-only privacy page must not set privacyOpen=true",
      );
      readOnlyPage.openAccount();
      assert.deepStrictEqual(JSON.parse(JSON.stringify(lastGoArgs)), [
        "/pages/account/index",
        { redirect: true },
      ]);

      // clearSession() wipes user-scoped pending idempotency queue & checkout contact
      const sessionMock = mockApi();
      sessionMock.api.setSession({ token: "tok_clean_55", userId: "usr_clean_55" });
      sessionMock.storage.set("market.pending.v2.usr_clean_55", [{ key: "k1" }]);
      sessionMock.storage.set("market.checkout.contact.usr_clean_55", { receiver: "陈" });
      sessionMock.api.clearSession();
      assert.strictEqual(sessionMock.storage.has("market.pending.v2.usr_clean_55"), false);
      assert.strictEqual(sessionMock.storage.has("market.checkout.contact.usr_clean_55"), false);

      // Cart status labels & openable guard for Mode-A disabled scene / sellerType
      const mpCartPage = mockPage("cart", {
        session: () => ({ token: "tok_c", userId: "usr_c" }),
        request: async () => ({
          version: 1,
          items: [{ listingId: "off_tp_1", quantity: 2, selected: true }],
          merchantGroups: [
            {
              merchantId: "mer_tp",
              merchantName: "第三方店",
              sellerType: "MERCHANT",
              merchantActive: true,
              canCheckout: false,
              selectedCount: 1,
              selectedGoodsCents: 1800,
              mixedProgress: [],
              lines: [
                {
                  listingId: "off_tp_1",
                  title: "第三方胶带",
                  quantity: 2,
                  unit: "箱",
                  minOrderQty: 1,
                  purchaseStep: 1,
                  unitPriceCents: 900,
                  lineSubtotalCents: 1800,
                  selected: true,
                  purchasable: false,
                  statusCode: "SELLER_TYPE_NOT_ENABLED",
                },
              ],
            },
          ],
        }),
      });
      await mpCartPage.load();
      const renderedLine = mpCartPage.data.groups[0].lines[0];
      assert.strictEqual(renderedLine.statusText, "当前卖家类型暂未开放");
      assert.strictEqual(renderedLine.openable, false);

      // 2. Mini-program pages/account/index account deletion confirmation & active-order 409 handling
      let sessionCleared = false;
      let shouldRejectObligations = true;
      const delCmdCalls = [];
      const accountPage = mockPage(
        "account",
        {
          session: () =>
            sessionCleared ? null : { token: "tok_acc_1", userId: "usr_acc_1" },
          clearSession: () => {
            sessionCleared = true;
          },
          command: async (name, body) => {
            delCmdCalls.push([name, body]);
            if (shouldRejectObligations) {
              const err = new Error(
                "当前账号存在未完结的订单、售后退款或开票申请，请全部完结后再申请注销",
              );
              err.code = "ACCOUNT_HAS_ACTIVE_OBLIGATIONS";
              err.status = 409;
              err.ref = "ACCOUNT_HAS_ACTIVE_OBLIGATIONS";
              throw err;
            }
            return { id: "usr_acc_1", enabled: false };
          },
        },
        {
          showModal: (opts) => opts.success({ confirm: true }),
          showToast: () => {},
        },
      );
      accountPage.onShow();
      assert.strictEqual(accountPage.data.current.userId, "usr_acc_1");
      accountPage.openDeleteConfirm();
      accountPage.setData({ confirmation: "wrong" });
      await accountPage.submitDeleteAccount();
      assert.strictEqual(delCmdCalls.length, 0, "invalid confirmation must not dispatch network command");
      assert(accountPage.data.error.includes("DELETE"));

      accountPage.setData({ confirmation: "DELETE" });
      await accountPage.submitDeleteAccount();
      assert.strictEqual(delCmdCalls.length, 1);
      assert.strictEqual(delCmdCalls[0][0], "identity.deleteAccount");
      assert.strictEqual(sessionCleared, false, "409 active obligations must preserve buyer session");
      assert(accountPage.data.error.includes("未完结"));

      shouldRejectObligations = false;
      await accountPage.submitDeleteAccount();
      assert.strictEqual(delCmdCalls.length, 2);
      assert.strictEqual(sessionCleared, true, "successful deletion must clear buyer session");
      assert.strictEqual(accountPage.data.current, null);
      assert(accountPage.data.deletedNotice.includes("注销"));

      // 3. Admin-web Mode-A pcStorefrontEnabled guard, addressBook wipe & Vite React.lazy multi-chunk bundle check
      const appSrc = fs.readFileSync(path.join(webSrcRoot, "App.tsx"), "utf8");
      const addrPanelSrc = fs.readFileSync(
        path.join(webSrcRoot, "pages/storefront/BuyerAddressBookPanel.tsx"),
        "utf8",
      );
      const sfFormatSrc = fs.readFileSync(
        path.join(webSrcRoot, "pages/storefront/storefrontFormat.ts"),
        "utf8",
      );
      assert(appSrc.includes("pcStorefrontEnabled") && appSrc.includes("healthChecking"), "App.tsx must gate StorefrontApp mount on healthChecking & pcStorefrontEnabled");
      assert(appSrc.includes("lazy(") && appSrc.includes("<Suspense"), "App.tsx must lazy-split workspaces with React.lazy + Suspense");
      assert(
        addrPanelSrc.includes("localStorage.removeItem(addressStorageKeyOf(userId))"),
        "BuyerAddressBookPanel must purge user-scoped localStorage address book on deleteAccount",
      );
      assert(
        sfFormatSrc.includes("SCENE_NOT_ENABLED") &&
          sfFormatSrc.includes("SELLER_TYPE_NOT_ENABLED"),
        "storefrontFormat.ts must map SCENE_NOT_ENABLED and SELLER_TYPE_NOT_ENABLED cart status labels",
      );

      const distAssetsDir = path.join(root, "clients/admin-web/dist/assets");
      if (fs.existsSync(distAssetsDir)) {
        const jsFiles = fs
          .readdirSync(distAssetsDir)
          .filter((f) => f.endsWith(".js"));
        assert(
          jsFiles.length >= 10,
          `expected >= 10 code-split JS chunks in dist/assets, got ${jsFiles.length}`,
        );
        const entryJs = jsFiles.find((f) => /^index-.*\.js$/.test(f));
        assert(entryJs, "expected entry index-*.js chunk in dist/assets");
        assert(
          jsFiles.some((f) => /^mock-.*\.js$/.test(f)),
          "expected mock.ts to be isolated in its own lazy chunk",
        );
        const entryBytes = fs.statSync(path.join(distAssetsDir, entryJs)).size;
        assert(
          entryBytes < 350_000,
          `expected entry chunk < 350KB after React.lazy splitting, got ${entryBytes} bytes`,
        );
      }
    },
  );
  await test(
    "C044",
    "PR62 对公实收时间/专户披露、微信异常退款收口、Mode-A静默收窄、水单驳回重传、订单快照鉴权缩略图与零平台代收门禁",
    async () => {
      const webSrcRoot = path.join(root, "clients/admin-web/src");
      const readWeb = (rel) =>
        fs.readFileSync(path.join(webSrcRoot, rel), "utf8");
      const paymentsSrc = readWeb("pages/finance/PaymentsSection.tsx");
      const refundsSrc = readWeb("pages/finance/RefundsSection.tsx");
      const reconSrc = readWeb("pages/finance/ReconciliationSection.tsx");
      const finPageSrc = readWeb("pages/PlatformFinancePage.tsx");
      const checkoutWebSrc = readWeb("pages/storefront/CheckoutModal.tsx");
      const buyerCenterSrc = readWeb("pages/storefront/BuyerCenterView.tsx");
      const widgetsSrc = readWeb("pages/storefront/StorefrontWidgets.tsx");
      const settingsSrc = readWeb("pages/management/SettingsPage.tsx");
      const merchantsSrc = readWeb("pages/management/MerchantsPage.tsx");
      const appSrc = readWeb("App.tsx");
      const buyerPageSrc = readWeb("pages/Buyer.tsx");
      const mpCheckoutSrc = fs.readFileSync(
        path.join(mini, "pages/checkout/index.js"),
        "utf8",
      );
      const mpApiSrc = fs.readFileSync(path.join(mini, "utils/api.js"), "utf8");

      // 1. Eliminate illegal 平台代收 wording across web & mini-program
      assert(!checkoutWebSrc.includes("平台代收"), "CheckoutModal must not claim 平台代收");
      assert(!mpCheckoutSrc.includes("平台代收"), "Mini-program checkout must not claim 平台代收");
      assert(checkoutWebSrc.includes("按商家登记收款主体直收"));
      assert(mpCheckoutSrc.includes("商家直收"));

      // 2. PaymentsSection bank arrival timestamp, amount confirmation, PAYMENT_EXCEPTION warning & UTC+8
      assert(
        !paymentsSrc.includes("receivedAt: new Date().toISOString()"),
        "PaymentsSection must not hardcode new Date().toISOString() for bank arrival time",
      );
      assert(
        paymentsSrc.includes("bankReceivedAt") &&
          paymentsSrc.includes("bankAmountYuan") &&
          paymentsSrc.includes("超过锁库截止时间已转入异常收款") &&
          paymentsSrc.includes("formatShanghaiDateTime"),
        "PaymentsSection must wire receivedAt input, amount confirmation, late arrival warning & Shanghai time",
      );

      // 3. RefundsSection WeChat ABNORMAL offline resolution + safe channel fallback + page-2 payment hydration
      assert(
        refundsSrc.includes("resolveWechatAbnormalRefund") &&
          refundsSrc.includes("登记线下退款收口") &&
          !refundsSrc.includes('payment?.channel ?? "TEST"'),
        "RefundsSection must wire abnormal refund offline resolution and never default missing payment channel to TEST",
      );
      assert(
        finPageSrc.includes('"SUBMITTED"') &&
          finPageSrc.includes('tab === "refunds"') &&
          finPageSrc.includes("missingIds"),
        "PlatformFinancePage must fetch SUBMITTED vouchers and hydrate PaymentOrders on refunds load-more",
      );
      assert(reconSrc.includes("formatShanghaiDateTime"));

      // 4. WebP exclusion, iOS compressed JPEG, Settings PII card, Merchants allowedSellerTypes, App fail-closed
      assert(!widgetsSrc.includes("image/webp"), "StorefrontWidgets must reject image/webp");
      assert(!checkoutWebSrc.includes("WebP"), "CheckoutModal must not advertise WebP");
      assert(!buyerPageSrc.includes("WebP"), "Buyer.tsx must not advertise WebP");
      assert(mpApiSrc.includes('sizeType: ["compressed"]'), "Mini-program chooseMedia must pass compressed sizeType");
      assert(
        settingsSrc.includes("loadPiiEncryptionStatus") &&
          settingsSrc.includes("reencryptPii"),
        "SettingsPage must expose PII encryption status and key rotation controls for ADMIN",
      );
      assert(
        merchantsSrc.includes("allowedSellerTypes"),
        "MerchantsPage must filter/default sellerType options from /api/health allowedSellerTypes",
      );
      assert(
        appSrc.includes("() => !api.isLive()") &&
          buyerCenterSrc.includes("水单已驳回"),
        "App.tsx must fail-closed on pcStorefrontEnabled and BuyerCenterView must show rejected voucher reason",
      );

      // Strict CSP check on all touched TSX files
      for (const rel of [
        "pages/finance/PaymentsSection.tsx",
        "pages/finance/RefundsSection.tsx",
        "pages/finance/ReconciliationSection.tsx",
        "pages/PlatformFinancePage.tsx",
        "pages/storefront/CheckoutModal.tsx",
        "pages/storefront/BuyerCenterView.tsx",
        "pages/storefront/StorefrontWidgets.tsx",
        "pages/management/SettingsPage.tsx",
        "pages/management/MerchantsPage.tsx",
        "App.tsx",
        "pages/Buyer.tsx",
      ]) {
        const content = readWeb(rel);
        assert(!content.includes("style={{"), `${rel} must not contain inline style={{}}`);
        assert(!/\bstyle=\{/.test(content), `${rel} must not contain inline style={}`);
      }

      // 5. Mini-Program login health guard, clearance SCENE_NOT_ENABLED empty state, order bankPayee & rejected voucher & order-media fallback
      const loginPage = mockPage("login", {
        session: () => null,
        request: async (u) =>
          u === "/api/health" ? { wechatLogin: false, liveMode: false } : {},
      });
      loginPage.onShow();
      await new Promise((r) => setTimeout(r, 10));
      assert.strictEqual(loginPage.data.wechatLogin, false);

      let switchedToWholesale = "";
      const clearanceModeAPage = mockPage("clearance", {
        request: async () => {
          const err = new Error("当前板块暂未开放");
          err.code = "SCENE_NOT_ENABLED";
          throw err;
        },
      });
      await clearanceModeAPage.search();
      assert.strictEqual(clearanceModeAPage.data.sceneDisabled, true);
      assert.strictEqual(clearanceModeAPage.data.error, "");

      const homeModeAPage = mockPage("home", {
        session: () => null,
        request: async (u) => {
          if (u === "/api/health") return { enabledScenes: ["WHOLESALE"] };
          if (u === "/api/categories") return [{ code: "GENERAL", name: "综合百货" }];
          return { items: [], nextCursor: null };
        },
      });
      await homeModeAPage.search();
      assert.strictEqual(homeModeAPage.data.clearanceEnabled, false);

      let downloadedAuthHeader = "";
      let downloadedUrl = "";
      const mpOrderBankPage = mockPage("order", {
        session: () => ({ token: "tok_ord_62", userId: "usr_ord_62" }),
        request: async (u) =>
          u === "/api/health"
            ? {
                liveMode: true,
                bankTransfer: true,
                bankPayee: {
                  accountName: "浙江易富路实业有限公司",
                  bankBranch: "招行萧山支行",
                  accountNo: "571988889999",
                  simulated: false,
                },
              }
            : {
                id: "ord_bank_62",
                state: "PENDING_PAYMENT",
                paymentState: "UNPAID",
                totalCents: 8800,
                lines: [
                  {
                    lineId: "ln_1",
                    listingId: "off_suspended_1",
                    title: "已下架商品",
                    quantity: 2,
                    goodsCents: 8800,
                    disclosureSnapshot: JSON.stringify({ images: ["file_snap_62"] }),
                  },
                ],
                delivery: { method: "SHIP", receiver: "王", phone: "13800000000", address: "萧山" },
              },
        all: async (view) => {
          if (view === "payments") {
            return [{ id: "pay_ord_bank_62", orderId: "ord_bank_62", channel: "BANK", state: "PENDING" }];
          }
          if (view === "vouchers") {
            return [
              {
                id: "voc_rej_62",
                version: 1,
                paymentId: "pay_ord_bank_62",
                state: "REJECTED",
                bankReference: "REJECT:回单流水号模糊请重拍",
                submittedAt: "2026-11-27T08:00:00Z",
              },
            ];
          }
          return [];
        },
        downloadOrderMedia: async (orderId, evId) => {
          downloadedUrl = `/api/order-media/${orderId}/${evId}`;
          downloadedAuthHeader = "Bearer tok_ord_62";
          return "wxfile://tmp/order-snap-62.png";
        },
      });
      mpOrderBankPage.onLoad({ id: "ord_bank_62" });
      await mpOrderBankPage.load();
      assert.strictEqual(mpOrderBankPage.data.bankPayee.accountNo, "571988889999");
      assert.strictEqual(mpOrderBankPage.data.latestVoucher.state, "REJECTED");
      assert.strictEqual(mpOrderBankPage.data.latestVoucher.rejectReason, "回单流水号模糊请重拍");
      await mpOrderBankPage.onThumbError({
        currentTarget: {
          dataset: {
            orderId: "ord_bank_62",
            lineId: "ln_1",
            evidenceId: "file_snap_62",
          },
        },
      });
      assert.strictEqual(downloadedUrl, "/api/order-media/ord_bank_62/file_snap_62");
      assert.strictEqual(downloadedAuthHeader, "Bearer tok_ord_62");
      assert.strictEqual(
        mpOrderBankPage.data.order.lines[0].thumb,
        "wxfile://tmp/order-snap-62.png",
      );
      void switchedToWholesale;

      // PR #63: UTC+8 (Asia/Shanghai) deterministic timestamp formatting + dev login healthLoaded/catch guard
      const uiMod = loadModule("utils/ui.js", (p) => {
        if (p.includes("errors")) return loadModule("utils/errors.js", () => ({}));
        if (p.includes("api")) return { session: () => null, request: async () => ({}) };
        return {};
      });
      assert.strictEqual(uiMod.timeText("2026-11-27T16:30:00Z"), "2026-11-28 00:30");
      assert.strictEqual(uiMod.timeText("2026-11-27T01:05:59.123Z"), "2026-11-27 09:05");
      assert.strictEqual(uiMod.timeText("2026-11-27 19:05"), "2026-11-27 19:05");

      let resolvePendingHealth;
      const pendingHealthLoginPage = mockPage("login", {
        session: () => null,
        request: (u) =>
          u === "/api/health"
            ? new Promise((r) => {
                resolvePendingHealth = r;
              })
            : Promise.resolve({}),
      });
      pendingHealthLoginPage.setData({ dev: true });
      pendingHealthLoginPage.onShow();
      await Promise.resolve();
      assert.strictEqual(pendingHealthLoginPage.data.healthLoaded, false);
      resolvePendingHealth({ wechatLogin: true, liveMode: false });
      await new Promise((r) => setTimeout(r, 10));
      assert.strictEqual(pendingHealthLoginPage.data.healthLoaded, true);
      assert.strictEqual(pendingHealthLoginPage.data.wechatLogin, true);

      const failedHealthLoginPage = mockPage("login", {
        session: () => null,
        request: async (u) => {
          if (u === "/api/health") throw new Error("network down");
          return {};
        },
      });
      failedHealthLoginPage.setData({ dev: true });
      failedHealthLoginPage.onShow();
      await new Promise((r) => setTimeout(r, 10));
      assert.strictEqual(failedHealthLoginPage.data.healthLoaded, true);
      assert.strictEqual(failedHealthLoginPage.data.wechatLogin, false);
      const loginWxml = fs.readFileSync(path.join(mini, "pages/login/index.wxml"), "utf8");
      assert(loginWxml.includes("dev && !healthLoaded"), "login/index.wxml must guard dev before healthLoaded");
    },
  );
  await test("C045", "买家按包裹净量签收并将指定包裹提交给售后", async () => {
    const commands = [];
    const api = {
      command: async (name, payload) => {
        commands.push({ name, payload: JSON.parse(JSON.stringify(payload)) });
        return { id: "refund" };
      },
    };
    const page = mockPage("order", api, { showModal: ({ success }) => success({ confirm: true }) });
    page.load = async () => {};
    const first = { id: "first", quantities: { chair: 3, desk: 1 }, received: { chair: 1 } };
    const second = { id: "second", quantities: { chair: 2 } };
    page.setData({
      order: { shipped: { chair: 5, desk: 1 }, refundBudget: { inTransitRefundedQty: { chair: 1 } } },
      shipments: [first, second],
    });
    const event = { currentTarget: { dataset: { id: first.id } } };
    await page.receive(event);
    assert.deepStrictEqual(commands.pop(), {
      name: "shipment.receive", payload: { shipmentId: "first", cumulative: { desk: 1 } },
    });
    first.inTransitRefunded = { chair: 1 };
    await page.receive(event);
    assert.deepStrictEqual(commands.pop(), {
      name: "shipment.receive", payload: { shipmentId: "first", cumulative: { chair: 2, desk: 1 } },
    });

    page.data.order.refundBudget.frozenByShipment = { first: { chair: 1 } };
    await page.receive(event);
    assert.deepStrictEqual(commands.pop(), {
      name: "shipment.receive", payload: { shipmentId: "first", cumulative: { desk: 1 } },
    });
    const after = mockPage("aftersales", api);
    after.load = async () => {};
    after.setData({
      orderId: "order", type: "REFUND_ONLY", rows: [{ id: "chair", quantity: 1 }],
      reason: "在途包裹退款", evidenceIds: ["proof"], includeFreight: false,
      refundTargets: [{ value: "first" }, { value: "second" }], refundTargetIndex: 1,
    });
    await after.submit();
    assert.deepStrictEqual(commands.pop(), {
      name: "aftersales.open", payload: {
        orderId: "order", type: "REFUND_ONLY", quantities: { chair: 1 }, includeFreight: false,
        reason: "在途包裹退款", evidenceIds: ["proof"], refundPool: "PRE_RECEIPT", shipmentId: "second",
      },
    });
  });
  await test("C046", "P1-03 小程序账号A迟到401不得清除账号B的新会话", async () => {
    const callbacks = [];
    const env = mockApi({
      request: (r) => {
        callbacks.push(r);
      },
    });
    env.api.setSession({ userId: "userA", token: "tok_A" });
    const reqA = env.api.request("/api/query?view=orders&scope=buyer");
    assert.strictEqual(callbacks.length, 1);
    assert.strictEqual(callbacks[0].header.Authorization, "Bearer tok_A");

    // 切换至账号 B
    env.api.clearSession();
    env.api.setSession({ userId: "userB", token: "tok_B" });
    assert.strictEqual(env.api.session().token, "tok_B");

    // 账号 A 的迟到请求返回 HTTP 401
    callbacks[0].success({
      statusCode: 401,
      data: { code: "UNAUTHORIZED", message: "expired" },
    });
    let rejected = false;
    try {
      await reqA;
    } catch (e) {
      rejected = e && e.status === 401;
    }
    assert.strictEqual(rejected, true, "A's request should still reject with 401");
    assert.strictEqual(
      env.api.session() && env.api.session().token,
      "tok_B",
      "Account A late 401 cleared Account B session!",
    );

    // 确认当前活跃会话 B 自身收到 401 时仍正常清理
    const reqB = env.api.request("/api/query?view=orders&scope=buyer");
    callbacks[1].success({
      statusCode: 401,
      data: { code: "UNAUTHORIZED", message: "expired" },
    });
    await reqB.catch(() => {});
    assert.strictEqual(env.api.session(), null, "Active session B 401 must clear session");

    // R2-FE01: 账号 A 的迟到 200/403/500 必须被拒绝为 STALE_SESSION，不得把 A 的数据返回给 B
    const cbs2 = [];
    const env2 = mockApi({ request: (r) => cbs2.push(r) });
    env2.api.setSession({ userId: "userA", token: "tok_A2" });
    const late200A = env2.api.request("/api/query?view=orders&scope=buyer");
    const late403A = env2.api.request("/api/query?view=orders&scope=buyer");
    env2.api.clearSession();
    env2.api.setSession({ userId: "userB", token: "tok_B2" });
    cbs2[0].success({ statusCode: 200, data: { ok: true, data: { items: [{ id: "ord_A_leak" }] } } });
    cbs2[1].success({ statusCode: 403, data: { code: "FORBIDDEN" } });
    let stale200 = false;
    try {
      await late200A;
    } catch (e) {
      stale200 = Boolean(e && e.staleSession === true && e.code === "STALE_SESSION");
    }
    let stale403 = false;
    try {
      await late403A;
    } catch (e) {
      stale403 = Boolean(e && e.staleSession === true && e.code === "STALE_SESSION");
    }
    assert.strictEqual(stale200, true, "Mini-program Account A late 200 must reject as STALE_SESSION");
    assert.strictEqual(stale403, true, "Mini-program Account A late 403 must reject as STALE_SESSION");

    // R2-FE01: HTTP 200 损坏/非信封响应、408/429/409 IDEMPOTENCY_CONFLICT 均必须保留幂等键，order.place 8h 窗口内不误删
    const cbs3 = [];
    const env3 = mockApi({ request: (r) => cbs3.push(r) });
    env3.api.setSession({ userId: "userC", token: "tok_C" });
    // 预置一条 45 分钟前的 order.place 待确认凭证（在 8 小时窗口内，不得被 30 分钟通用 TTL 误删）
    const pKey = "market.pending.v2.userC";
    const txKey = "market.tx.pending.v1.userC";
    env3.storage.set(pKey, [
      {
        scope: "checkout.old",
        name: "order.place",
        fingerprint: JSON.stringify({ checkoutQuoteId: "q_old_45m" }),
        key: "idem_45m_keep",
        createdAt: Date.now() - 45 * 60 * 1000,
      },
    ]);
    const pOld45m = env3.api.command("order.place", { checkoutQuoteId: "q_old_45m" }, "checkout.old");
    assert.strictEqual(
      cbs3[0].header["Idempotency-Key"],
      "idem_45m_keep",
      "order.place pending key within 8h must NOT be pruned at 30m",
    );
    // 返回 200 损坏 HTML 响应 -> 必须抛出 MALFORMED_RESPONSE 且保留高危幂等键
    cbs3[0].success({ statusCode: 200, data: "<html>502</html>" });
    let malformedErr = null;
    try {
      await pOld45m;
    } catch (e) {
      malformedErr = e;
    }
    assert.strictEqual(
      Boolean(malformedErr && malformedErr.code === "MALFORMED_RESPONSE" && malformedErr.outcomeUnknown === true),
      true,
      "Mini-program HTTP 200 HTML must reject with MALFORMED_RESPONSE(outcomeUnknown=true)",
    );
    assert.strictEqual(
      (env3.storage.get(txKey) || []).some((x) => x.key === "idem_45m_keep"),
      true,
      "MALFORMED_RESPONSE must retain pending idempotency key in high-stakes tx store",
    );

    // 429 和 409 IDEMPOTENCY_CONFLICT 必须保留幂等键；结构化 422 CHECKOUT_QUOTE_EXPIRED 才释放
    const p429 = env3.api.command("order.place", { checkoutQuoteId: "q_old_45m" }, "checkout.old");
    assert.strictEqual(cbs3[1].header["Idempotency-Key"], "idem_45m_keep");
    cbs3[1].success({ statusCode: 429, data: { code: "RATE_LIMITED" } });
    await p429.catch(() => {});
    assert.strictEqual(
      (env3.storage.get(txKey) || []).some((x) => x.key === "idem_45m_keep"),
      true,
      "HTTP 429 must retain pending idempotency key",
    );

    const p409 = env3.api.command("order.place", { checkoutQuoteId: "q_old_45m" }, "checkout.old");
    assert.strictEqual(cbs3[2].header["Idempotency-Key"], "idem_45m_keep");
    cbs3[2].success({ statusCode: 409, data: { code: "IDEMPOTENCY_CONFLICT" } });
    await p409.catch(() => {});
    assert.strictEqual(
      (env3.storage.get(txKey) || []).some((x) => x.key === "idem_45m_keep"),
      true,
      "HTTP 409 IDEMPOTENCY_CONFLICT must retain pending idempotency key",
    );

    const p422 = env3.api.command("order.place", { checkoutQuoteId: "q_old_45m" }, "checkout.old");
    assert.strictEqual(cbs3[3].header["Idempotency-Key"], "idem_45m_keep");
    cbs3[3].success({ statusCode: 422, data: { code: "CHECKOUT_QUOTE_EXPIRED" } });
    await p422.catch(() => {});
    assert.strictEqual(
      (env3.storage.get(txKey) || []).some((x) => x.key === "idem_45m_keep"),
      false,
      "Definite structured 422 CHECKOUT_QUOTE_EXPIRED must release pending idempotency key",
    );

    // R3-FE01: 小程序 401 过期/显式退出重登不得清除未确认高危凭证、HTTP 204（含非ID回执命令 payment.voucher）不得绕过校验、复用历史 key 自动识别恢复重放
    const cbs4 = [];
    const env4 = mockApi({ request: (r) => cbs4.push(r) });
    env4.api.setSession({ userId: "userR3", token: "tok_r3_1" });
    const pPay1 = env4.api.command("payment.voucher", { paymentId: "pay_r3", evidenceIds: ["ev1"] }, "vou.pay_r3");
    const keyR3 = cbs4[0].header["Idempotency-Key"];
    // 1. 非 ID 回执命令返回 HTTP 204 -> 仍必须拒绝为 MALFORMED_RESPONSE 且保留高危幂等键
    cbs4[0].success({ statusCode: 204, data: "" });
    let err204 = null;
    try {
      await pPay1;
    } catch (e) {
      err204 = e;
    }
    assert.strictEqual(
      Boolean(err204 && err204.code === "MALFORMED_RESPONSE" && err204.outcomeUnknown === true),
      true,
      "Mini-program HTTP 204 on payment.voucher must throw MALFORMED_RESPONSE(outcomeUnknown=true)!",
    );

    // 2. 遭遇 HTTP 401 会话过期 + 显式 clearSession() 退出后重新登录同一 userId -> 不得清除高危未确认凭证
    const p401 = env4.api.request("/api/query?view=orders&scope=buyer");
    cbs4[1].success({ statusCode: 401, data: { code: "UNAUTHORIZED" } });
    await p401.catch(() => {});
    assert.strictEqual(env4.api.session(), null, "401 must expire auth session");
    env4.api.setSession({ userId: "userR3", token: "tok_r3_2" });
    env4.api.clearSession();
    env4.api.setSession({ userId: "userR3", token: "tok_r3_3" });

    // 3. 复用历史 key 且不显式传 isRecoveryReplay -> 遭遇 403/404/422 SCENE_NOT_ENABLED 必须自动识别恢复重放并保留 key！
    const pPay2 = env4.api.command("payment.voucher", { paymentId: "pay_r3", evidenceIds: ["ev1"] }, "vou.pay_r3");
    assert.strictEqual(
      cbs4[2].header["Idempotency-Key"],
      keyR3,
      "Mini-program 401 expiry + clearSession + re-login must preserve unconfirmed high-stakes Idempotency-Key!",
    );
    cbs4[2].success({ statusCode: 403, data: { code: "FORBIDDEN" } });
    await pPay2.catch(() => {});

    const pPay3 = env4.api.command("payment.voucher", { paymentId: "pay_r3", evidenceIds: ["ev1"] }, "vou.pay_r3");
    assert.strictEqual(
      cbs4[3].header["Idempotency-Key"],
      keyR3,
      "Mini-program reused key hitting 403 must auto-detect recovery replay and retain key!",
    );
    cbs4[3].success({ statusCode: 422, data: { code: "SCENE_NOT_ENABLED" } });
    await pPay3.catch(() => {});

    const pPay4 = env4.api.command("payment.voucher", { paymentId: "pay_r3", evidenceIds: ["ev1"] }, "vou.pay_r3");
    assert.strictEqual(
      cbs4[4].header["Idempotency-Key"],
      keyR3,
      "Mini-program reused key hitting guard 422 SCENE_NOT_ENABLED must retain key!",
    );
    cbs4[4].success({ statusCode: 200, data: { ok: true, data: { id: "vou_r3_ok" } } });
    const payRes = await pPay4;
    assert.strictEqual(payRes.id, "vou_r3_ok");
  });
  await test("C047", "P1-07 小程序并发搜索与订单切页采用最新请求优先且不丢弃最新查询", async () => {
    const pendingHome = [];
    const home = mockPage("home", {
      request: (u) => {
        if (u === "/api/health") return Promise.resolve({ enabledScenes: ["WHOLESALE", "CLEARANCE"] });
        if (u === "/api/categories") return Promise.resolve([{ code: "CAT1", name: "分类1" }]);
        return new Promise((resolve) => pendingHome.push({ url: u, resolve }));
      },
    });
    home.setData({ q: "old" });
    const pOld = home.search();
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(pendingHome.length, 1, "First home search should be in flight");

    // 在首次搜索未返回时立即发起新搜索
    home.setData({ q: "new" });
    const pNew = home.search();
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(pendingHome.length, 2, "Latest home search must NOT be dropped by busy lock!");

    // 新请求先返回，旧请求后返回
    pendingHome[1].resolve({ items: [{ id: "item_new", title: "新结果", scene: "WHOLESALE", unitPriceCents: 100 }], nextCursor: "" });
    await pNew;
    pendingHome[0].resolve({ items: [{ id: "item_old", title: "旧结果", scene: "WHOLESALE", unitPriceCents: 100 }], nextCursor: "" });
    await pOld;
    assert.deepStrictEqual(
      Array.from(home.data.items, (x) => x.id),
      ["item_new"],
      "Stale home search result must not overwrite latest search result!",
    );

    // 订单页快速切换状态 Tab
    const pendingOrders = [];
    const ordersPage = mockPage("orders", {
      session: () => ({ userId: "buyer1", token: "tok1" }),
      request: (u) => new Promise((resolve) => pendingOrders.push({ url: u, resolve })),
    });
    const pTab1 = ordersPage.pickTab({ currentTarget: { dataset: { code: "PENDING_PAYMENT" } } });
    await Promise.resolve();
    const pTab2 = ordersPage.pickTab({ currentTarget: { dataset: { code: "ACTIVE" } } });
    await Promise.resolve();
    assert.strictEqual(pendingOrders.length, 2, "Latest order tab switch must NOT be dropped by busy lock!");
    pendingOrders[1].resolve({ items: [{ id: "ord_active", state: "ACTIVE", totalCents: 100, lines: [] }], nextCursor: "" });
    await pTab2;
    pendingOrders[0].resolve({ items: [{ id: "ord_unpaid", state: "PENDING_PAYMENT", totalCents: 100, lines: [] }], nextCursor: "" });
    await pTab1;
    assert.deepStrictEqual(
      Array.from(ordersPage.data.items, (x) => x.id),
      ["ord_active"],
      "Stale order tab response must not overwrite active tab!",
    );

    // 订单页加载更多途中切换 Tab，旧 Tab 的分页响应不得追加到新 Tab
    ordersPage.setData({ cursor: "cur_active_2" });
    const pMore = ordersPage.more();
    await Promise.resolve();
    const pSwitch = ordersPage.pickTab({ currentTarget: { dataset: { code: "COMPLETED" } } });
    await Promise.resolve();
    assert.strictEqual(pendingOrders.length, 4, "Tab switch during loadMore must not be dropped");
    pendingOrders[3].resolve({ items: [{ id: "ord_done", state: "COMPLETED", totalCents: 200, lines: [] }], nextCursor: "" });
    await pSwitch;
    pendingOrders[2].resolve({ items: [{ id: "ord_active_p2", state: "ACTIVE", totalCents: 300, lines: [] }], nextCursor: "" });
    await pMore;
    assert.deepStrictEqual(
      Array.from(ordersPage.data.items, (x) => x.id),
      ["ord_done"],
      "Stale loadMore page from previous tab must not append into switched tab!",
    );
  });
  await test("C048", "P1-07 小程序询价/售后/发票与订单角标改为真实游标分页，超20页不再报错崩溃", async () => {
    const makePagedRequest = (viewName) => {
      const seenUrls = [];
      const request = (u) => {
        seenUrls.push(u);
        if (u.startsWith("/api/catalog/")) return Promise.resolve({ id: "lot1", title: "清仓设备", scene: "CLEARANCE", saleMode: "PIECE" });
        const curMatch = /[?&]cursor=([^&]+)/.exec(u);
        const pageNum = curMatch ? Number(decodeURIComponent(curMatch[1]).replace("p_", "")) : 1;
        return Promise.resolve({
          items: [
            viewName === "quotes"
              ? { id: "q_" + pageNum, lotId: "lot1", state: "ISSUED", goodsTotalCents: 1000, quantity: 1 }
              : viewName === "aftersales"
                ? { id: "af_" + pageNum, orderId: "ord_1", state: "APPLIED", type: "REFUND_ONLY", refundCents: 500 }
                : { id: "inv_" + pageNum, orderId: "ord_1", state: "REQUESTED", amountCents: 1000, title: "抬头" + pageNum },
          ],
          nextCursor: pageNum < 25 ? "p_" + (pageNum + 1) : "",
        });
      };
      return { request, seenUrls };
    };

    const qMock = makePagedRequest("quotes");
    const quotesPage = mockPage("quotes", {
      session: () => ({ userId: "buyer1", token: "tok1" }),
      request: qMock.request,
      page: (view, extra) => qMock.request("/api/query?view=" + view + "&scope=buyer" + (extra && extra.cursor ? "&cursor=" + extra.cursor : "")),
    });
    await quotesPage.load();
    assert.strictEqual(quotesPage.data.error, "", "quotes page must not fail when >20 pages exist");
    assert.strictEqual(quotesPage.data.items.length, 1, "quotes initial load fetches page 1");
    assert.strictEqual(quotesPage.data.quotesCursor, "p_2", "quotes preserves nextCursor for pagination");
    await quotesPage.moreQuotes();
    assert.strictEqual(quotesPage.data.items.length, 2, "quotes loadMore appends page 2");

    const afMock = makePagedRequest("aftersales");
    const afPage = mockPage("aftersales", {
      session: () => ({ userId: "buyer1", token: "tok1" }),
      request: afMock.request,
      page: (view, extra) => afMock.request("/api/query?view=" + view + "&scope=buyer" + (extra && extra.cursor ? "&cursor=" + extra.cursor : "")),
    });
    await afPage.load();
    assert.strictEqual(afPage.data.error, "", "aftersales page must not fail when >20 pages exist");
    assert.strictEqual(afPage.data.cases.length, 1);
    assert.strictEqual(afPage.data.casesCursor, "p_2");
    await afPage.moreCases();
    assert.strictEqual(afPage.data.cases.length, 2);

    const invMock = makePagedRequest("invoices");
    const invPage = mockPage("invoices", {
      session: () => ({ userId: "buyer1", token: "tok1" }),
      request: invMock.request,
      page: (view, extra) => invMock.request("/api/query?view=" + view + "&scope=buyer" + (extra && extra.cursor ? "&cursor=" + extra.cursor : "")),
    });
    await invPage.load();
    assert.strictEqual(invPage.data.error, "", "invoices page must not fail when >20 pages exist");
    assert.strictEqual(invPage.data.records.length, 1);
    assert.strictEqual(invPage.data.recordsCursor, "p_2");
    await invPage.moreRecords();
    assert.strictEqual(invPage.data.records.length, 2);

    // R2-FE02: 小程序订单页待办角标三态诚实校验（完整计数 N / 部分计数 N+ / 不可用 —）
    const ordersWxml = fs.readFileSync(
      path.join(mini, "pages/orders/index.wxml"),
      "utf8",
    );
    assert(
      ordersWxml.includes("quoteBadgeText") &&
        ordersWxml.includes("aftersalesBadgeText") &&
        ordersWxml.includes("tabCountText[item.code]"),
      "orders/index.wxml must render 3-state badge text fields (quoteBadgeText, aftersalesBadgeText, tabCountText)",
    );

    // 场景 A: 完整页 (nextCursor === "") -> 精确数字 "2" / "1"
    const ordComplete = mockPage("orders", {
      session: () => ({ userId: "buyer_b1", token: "tok_b1" }),
      page: async (view) => {
        if (view === "quotes") {
          return { items: [{ id: "q1", state: "ISSUED" }, { id: "q2", state: "ACCEPTED" }], nextCursor: "" };
        }
        return { items: [{ id: "a1", state: "APPLIED" }], nextCursor: "" };
      },
      request: async () => ({
        items: [
          { id: "o1", state: "PENDING_PAYMENT", totalCents: 100, lines: [] },
          { id: "o2", state: "ACTIVE", totalCents: 200, lines: [] },
        ],
        nextCursor: "",
      }),
    });
    await ordComplete.loadHubBadges();
    await ordComplete.load(false);
    assert.strictEqual(ordComplete.data.quoteBadgeStatus, "complete");
    assert.strictEqual(ordComplete.data.quoteBadgeText, "2");
    assert.strictEqual(ordComplete.data.aftersalesBadgeStatus, "complete");
    assert.strictEqual(ordComplete.data.aftersalesBadgeText, "1");
    assert.strictEqual(ordComplete.data.tabCountStatus.PENDING_PAYMENT, "complete");
    assert.strictEqual(ordComplete.data.tabCountText.PENDING_PAYMENT, "1");
    assert.strictEqual(ordComplete.data.tabCountText.ACTIVE, "1");

    // 场景 B: 存在 nextCursor -> 必须标注部分计数 "+" ("1+" / "0+")
    const ordPartial = mockPage("orders", {
      session: () => ({ userId: "buyer_b2", token: "tok_b2" }),
      page: async (view) => {
        if (view === "quotes") {
          return { items: [{ id: "q1", state: "ISSUED" }], nextCursor: "cur_q2" };
        }
        return { items: [{ id: "a1", state: "CLOSED" }], nextCursor: "cur_a2" };
      },
      request: async () => ({
        items: [{ id: "o1", state: "PENDING_PAYMENT", totalCents: 100, lines: [] }],
        nextCursor: "cur_o2",
      }),
    });
    await ordPartial.loadHubBadges();
    await ordPartial.load(false);
    assert.strictEqual(ordPartial.data.quoteBadgeStatus, "partial");
    assert.strictEqual(ordPartial.data.quoteBadgeText, "1+");
    assert.strictEqual(ordPartial.data.aftersalesBadgeStatus, "partial");
    assert.strictEqual(ordPartial.data.aftersalesBadgeText, "0+");
    assert.strictEqual(ordPartial.data.tabCountStatus.PENDING_PAYMENT, "partial");
    assert.strictEqual(ordPartial.data.tabCountText.PENDING_PAYMENT, "1+");
    assert.strictEqual(ordPartial.data.tabCountStatus.ACTIVE, "partial");
    assert.strictEqual(ordPartial.data.tabCountText.ACTIVE, "0+");

    // 场景 C: 请求失败 -> 必须标注 unavailable 且展示 "—"，禁止伪造 0
    const ordUnavailable = mockPage("orders", {
      session: () => ({ userId: "buyer_b3", token: "tok_b3" }),
      page: async () => {
        throw new Error("503 Service Unavailable");
      },
      request: async () => {
        throw new Error("503 Service Unavailable");
      },
    });
    await ordUnavailable.loadHubBadges();
    await ordUnavailable.load(false);
    assert.strictEqual(ordUnavailable.data.quoteBadgeStatus, "unavailable");
    assert.strictEqual(ordUnavailable.data.quoteBadgeText, "—");
    assert.strictEqual(ordUnavailable.data.aftersalesBadgeStatus, "unavailable");
    assert.strictEqual(ordUnavailable.data.aftersalesBadgeText, "—");
    assert.strictEqual(ordUnavailable.data.tabCountStatus.PENDING_PAYMENT, "unavailable");
    assert.strictEqual(ordUnavailable.data.tabCountText.PENDING_PAYMENT, "—");
    assert.strictEqual(ordUnavailable.data.tabCountStatus.ACTIVE, "unavailable");
    assert.strictEqual(ordUnavailable.data.tabCountText.ACTIVE, "—");
  });
  const result = {
    passed: pass,
    failed: fail,
    environment:
      "Node VM with actual client JS and Mock wx/API. NOT WeChat Developer Tools, NOT browser UI acceptance.",
    checks: rows,
  };
  const resultsDir = path.join(root, "verification/results");
  fs.mkdirSync(resultsDir, { recursive: true });
  fs.writeFileSync(
    path.join(resultsDir, "client-summary.json"),
    JSON.stringify(result, null, 2),
  );
  console.log("RESULT passed=" + pass + " failed=" + fail);
  process.exitCode = fail ? 1 : 0;
})();
