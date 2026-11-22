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
function mockApi() {
  const storage = new Map();
  const calls = [];
  const responses = [];
  const wx = {
    getStorageSync: (k) => storage.get(k),
    setStorageSync: (k, v) => storage.set(k, v),
    removeStorageSync: (k) => storage.delete(k),
    request: (r) => {
      calls.push(r);
      const f = responses.shift();
      if (!f) throw new Error("Missing mock response");
      f(r);
    },
    navigateTo: (r) => calls.push(r),
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(mini, "utils/api.js"), "utf8"), {
    module,
    exports: module.exports,
    require: (p) =>
      p.includes("generated/commands")
        ? require(path.join(mini, "generated/commands.js"))
        : { apiBase: "https://test.invalid/" },
    wx,
    console,
    Uint8Array,
    Promise,
    Date,
    Math,
    encodeURIComponent,
  });
  return { api: module.exports, wx, calls, responses, storage };
}
function mockPage(name, api, wxExtra = {}) {
  let definition;
  const wx = Object.assign(
    {
      navigateTo() {},
      redirectTo() {},
      setStorageSync() {},
      getStorageSync() {
        return null;
      },
      removeStorageSync() {},
      showToast() {},
    },
    wxExtra,
  );
  const ui = {
    api,
    money: (n) => (Number(n || 0) / 100).toFixed(2),
    state: (x) => x,
    form: (e) => ({ [e.currentTarget.dataset.field]: e.detail.value }),
    run: async (page, fn) => {
      if (page.data.busy) return;
      page.setData({ busy: true, error: "" });
      try {
        return await fn();
      } catch (e) {
        page.setData({ error: e.message || e.errMsg });
      } finally {
        page.setData({ busy: false });
      }
    },
  };
  vm.runInNewContext(
    fs.readFileSync(path.join(mini, "pages", name, "index.js"), "utf8"),
    {
      Page: (p) => (definition = p),
      require: () => ui,
      wx,
      console,
      Date,
      Number,
      Object,
      Promise,
      encodeURIComponent,
    },
  );
  const page = Object.assign({}, definition, {
    data: structuredClone(definition.data),
    setData(p) {
      Object.assign(this.data, p);
    },
  });
  return page;
}
(async () => {
  await test("C001", "小程序所有注册页面都有四件套", () => {
    const config = JSON.parse(
      fs.readFileSync(path.join(mini, "app.json"), "utf8"),
    );
    assert.equal(config.pages.length, 11);
    for (const page of config.pages)
      for (const ext of ["js", "json", "wxml", "wxss"])
        assert(fs.existsSync(path.join(mini, page + "." + ext)));
    assert(config.pages.includes("pages/clearance/index"));
    assert(config.pages.includes("pages/wholesale/index"));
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
    await assert.rejects(() =>
      m.api.command("order.place", { checkoutQuoteId: "q" }),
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
      for (const m of s.matchAll(/api\.command\('([^']+)'/g))
        assert(registry[m[1]], "unknown command " + m[1]);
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
