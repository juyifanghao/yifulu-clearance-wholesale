/**
 * SettingsPage 拆解模块（settingsModel / useAuditLogs / SettingsPage）单元测试与并发隔离回归测试。
 * 覆盖纯函数筛选、游标去重追加、权限显隐、账号/店铺摘要解析，以及跨操作人切换时的 loadMoreAudit 防串户守卫。
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const adminRequire = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const React = adminRequire("react");
const { createElement, act } = React;
const { createRoot } = adminRequire("react-dom/client");
const { renderToStaticMarkup } = adminRequire("react-dom/server");
const { createServer, createServerModuleRunner } = await import(
  pathToFileURL(adminRequire.resolve("vite"))
);

const rootDir = fileURLToPath(
  new URL("../../clients/admin-web", import.meta.url),
);
const srcPath = (rel) =>
  fileURLToPath(new URL(`../../clients/admin-web/src/${rel}`, import.meta.url));

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

class FakeNode {
  constructor(nodeType, ownerDocument) {
    this.nodeType = nodeType;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
  }
  appendChild(child) {
    return this.insertBefore(child, null);
  }
  insertBefore(child, before) {
    if (child.nodeType === 11) {
      for (const n of [...child.childNodes]) this.insertBefore(n, before);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    const idx = before ? this.childNodes.indexOf(before) : -1;
    if (idx >= 0) this.childNodes.splice(idx, 0, child);
    else this.childNodes.push(child);
    return child;
  }
  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
}

class FakeText extends FakeNode {
  constructor(text, ownerDocument) {
    super(3, ownerDocument);
    this._data = String(text);
  }
  get nodeValue() {
    return this._data;
  }
  set nodeValue(val) {
    this._data = String(val);
  }
  get textContent() {
    return this._data;
  }
  set textContent(val) {
    this._data = String(val);
  }
}

class FakeComment extends FakeNode {
  constructor(text, ownerDocument) {
    super(8, ownerDocument);
    this.data = String(text);
  }
  get textContent() {
    return "";
  }
}

class FakeFragment extends FakeNode {
  constructor(ownerDocument) {
    super(11, ownerDocument);
  }
}

class FakeElement extends FakeNode {
  constructor(tagName, ownerDocument, namespaceURI = "http://www.w3.org/1999/xhtml") {
    super(1, ownerDocument);
    this.tagName = String(tagName).toUpperCase();
    this.nodeName = this.tagName;
    this.namespaceURI = namespaceURI;
    this.attributes = new Map();
    this.style = {};
    this.value = "";
    this.disabled = false;
    this.type = "";
    this._listeners = new Map();
  }
  get options() {
    return this.childNodes.filter((n) => n.nodeType === 1 && n.tagName === "OPTION");
  }
  get className() {
    return this.attributes.get("class") ?? "";
  }
  set className(val) {
    this.attributes.set("class", String(val));
  }
  get textContent() {
    return this.childNodes.map((n) => n.textContent ?? "").join("");
  }
  set textContent(val) {
    for (const c of [...this.childNodes]) this.removeChild(c);
    if (val !== "" && val !== null && val !== undefined) {
      this.appendChild(new FakeText(val, this.ownerDocument));
    }
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === "disabled") this.disabled = true;
    if (name === "value") this.value = String(value);
  }
  removeAttribute(name) {
    this.attributes.delete(name);
    if (name === "disabled") this.disabled = false;
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, new Set());
    this._listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }
  querySelectorAll(tag) {
    const target = String(tag).toUpperCase();
    const out = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 1) {
          if (child.tagName === target) out.push(child);
          walk(child);
        }
      }
    };
    walk(this);
    return out;
  }
}

function getReactProps(el) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? el[key] : null;
}

function findButtons(container, label) {
  return container
    .querySelectorAll("button")
    .filter((btn) => btn.textContent.includes(label));
}

function clickReactButton(btn) {
  assert.ok(btn, "目标按钮必须存在");
  assert.equal(btn.disabled, false, `按钮 "${btn.textContent.trim()}" 当前为禁用状态`);
  const props = getReactProps(btn);
  assert.equal(typeof props?.onClick, "function", "按钮缺少 React onClick 处理器");
  props.onClick({
    preventDefault() {},
    stopPropagation() {},
    currentTarget: btn,
    target: btn,
  });
}

async function flushUi(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

const ADMIN_A_ACCESS = {
  kind: "authenticated",
  scope: "platform",
  userId: "usr_platform_admin_a",
  platformRoles: ["ADMIN"],
  permissions: ["platform.audit.read", "platform.order.read"],
  memberMerchantIds: [],
};

const ADMIN_B_ACCESS = {
  kind: "authenticated",
  scope: "platform",
  userId: "usr_platform_admin_b",
  platformRoles: ["ADMIN"],
  permissions: ["platform.audit.read", "platform.order.read"],
  memberMerchantIds: [],
};

const LIMITED_PLATFORM_ACCESS = {
  kind: "authenticated",
  scope: "platform",
  userId: "usr_platform_support",
  platformRoles: ["SUPPORT"],
  permissions: ["platform.order.read"],
  memberMerchantIds: [],
};

test.describe("SettingsPage 拆解模块纯函数、权限显隐与并发隔离回归", () => {
  let viteServer;
  let settingsModel;
  let SettingsPage;
  let apiModule;

  test.before(async () => {
    const doc = {
      nodeType: 9,
      defaultView: null,
      activeElement: null,
      createElement(tag) {
        return new FakeElement(tag, doc);
      },
      createElementNS(ns, tag) {
        return new FakeElement(tag, doc, ns);
      },
      createTextNode(text) {
        return new FakeText(text, doc);
      },
      createComment(text) {
        return new FakeComment(text, doc);
      },
      createDocumentFragment() {
        return new FakeFragment(doc);
      },
      addEventListener() {},
      removeEventListener() {},
    };
    doc.body = new FakeElement("body", doc);
    doc.documentElement = new FakeElement("html", doc);
    doc.documentElement.appendChild(doc.body);
    doc.activeElement = doc.body;
    const storage = new Map();
    const fakeWindow = {
      document: doc,
      HTMLIFrameElement: class {},
      HTMLElement: FakeElement,
      Element: FakeElement,
      Node: FakeNode,
      location: {
        href: "http://localhost/console/#platform/settings",
        origin: "http://localhost",
        protocol: "http:",
        host: "localhost",
        pathname: "/console/",
        search: "",
        hash: "#platform/settings",
      },
      localStorage: {
        getItem: (k) => (storage.has(k) ? storage.get(k) : null),
        setItem: (k, v) => storage.set(k, String(v)),
        removeItem: (k) => storage.delete(k),
        clear: () => storage.clear(),
      },
      sessionStorage: {
        getItem: () => null,
        setItem() {},
        removeItem() {},
        clear() {},
      },
      addEventListener() {},
      removeEventListener() {},
      requestAnimationFrame: (cb) => setTimeout(() => cb(Date.now()), 0),
      cancelAnimationFrame: (id) => clearTimeout(id),
      IS_REACT_ACT_ENVIRONMENT: true,
    };
    doc.defaultView = fakeWindow;
    globalThis.window = fakeWindow;
    globalThis.document = doc;
    globalThis.localStorage = fakeWindow.localStorage;
    globalThis.sessionStorage = fakeWindow.sessionStorage;
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    globalThis.HTMLElement = FakeElement;
    globalThis.HTMLIFrameElement = fakeWindow.HTMLIFrameElement;
    globalThis.Element = FakeElement;
    globalThis.Node = FakeNode;

    viteServer = await createServer({
      root: rootDir,
      configFile: false,
      logLevel: "silent",
      server: { middlewareMode: true, hmr: false, watch: null },
      optimizeDeps: { noDiscovery: true },
      esbuild: { jsx: "automatic" },
    });
    const runner = createServerModuleRunner(viteServer.environments.ssr);
    const [modelMod, pageMod, apiMod] = await Promise.all([
      runner.import(srcPath("pages/management/settings/settingsModel.ts")),
      runner.import(srcPath("pages/management/SettingsPage.tsx")),
      runner.import(srcPath("services/api.ts")),
    ]);
    settingsModel = modelMod;
    SettingsPage = pageMod.SettingsPage;
    apiModule = apiMod.api;
  });

  test.after(async () => {
    if (viteServer) {
      await viteServer.close();
    }
  });

  const SAMPLE_AUDIT_LOGS = [
    {
      id: "aud_demo_01",
      version: 1,
      ownerId: "usr_platform_admin",
      merchantId: "mer_self_01",
      command: "ApproveMerchant",
      targetType: "Merchant",
      targetId: "mer_self_01",
      requestKey: "req_demo_01",
      occurredAt: "2026-12-01 09:30:00",
    },
    {
      id: "aud_demo_02",
      version: 1,
      ownerId: "usr_platform_ops",
      merchantId: "mer_self_01",
      command: "PublishListing",
      targetType: "Listing",
      targetId: "lst_demo_201",
      requestKey: "req_demo_02",
      occurredAt: "2026-12-01 10:15:00",
    },
    {
      id: "aud_demo_03",
      version: 1,
      ownerId: "usr_platform_finance",
      merchantId: "",
      command: "VerifyBankVoucher",
      targetType: "BankVoucher",
      targetId: "voc_demo_088",
      requestKey: "req_demo_03",
      occurredAt: "2026-12-01 11:00:00",
    },
  ];

  test("filterAuditLogs 按业务领域与中英文关键词准确筛选", () => {
    const sample = [
      ...SAMPLE_AUDIT_LOGS,
      {
        id: "aud_sec_01",
        version: 1,
        ownerId: "usr_sec_admin",
        merchantId: "",
        command: "ReencryptSensitiveAggregates",
        targetType: "AggregateSnapshot",
        targetId: "snap_001",
        requestKey: "req_sec_01",
        occurredAt: "2026-12-01 12:00:00",
      },
    ];

    assert.equal(
      settingsModel.filterAuditLogs(sample, settingsModel.ALL_AUDIT_GROUPS, "").length,
      4,
    );
    assert.deepEqual(
      settingsModel.filterAuditLogs(sample, "财务与开票", "").map((x) => x.id),
      ["aud_demo_03"],
    );
    assert.deepEqual(
      settingsModel.filterAuditLogs(sample, "系统与安全", "").map((x) => x.id),
      ["aud_sec_01"],
    );
    // 关键词支持中文操作事项、原始命令名、目标单号与执行人（大小写不敏感）
    assert.deepEqual(
      settingsModel.filterAuditLogs(sample, settingsModel.ALL_AUDIT_GROUPS, "重加密").map((x) => x.id),
      ["aud_sec_01"],
    );
    assert.deepEqual(
      settingsModel.filterAuditLogs(sample, settingsModel.ALL_AUDIT_GROUPS, "VOC_DEMO_088").map((x) => x.id),
      ["aud_demo_03"],
    );
    assert.deepEqual(
      settingsModel.filterAuditLogs(sample, "商家与准入", "mer_self_01").map((x) => x.id),
      ["aud_demo_01"],
    );
    assert.deepEqual(
      settingsModel.filterAuditLogs(sample, "财务与开票", "lst_demo_201"),
      [],
    );
  });

  test("appendUniqueAuditLogs 按 id 去重并保持原顺序且不修改入参", () => {
    const prev = [
      SAMPLE_AUDIT_LOGS[0],
      SAMPLE_AUDIT_LOGS[1],
    ];
    const nextPage = [
      { ...SAMPLE_AUDIT_LOGS[1], occurredAt: "dup_from_prev" },
      SAMPLE_AUDIT_LOGS[2],
      { ...SAMPLE_AUDIT_LOGS[2], occurredAt: "dup_within_page" },
    ];
    const merged = settingsModel.appendUniqueAuditLogs(prev, nextPage);
    assert.deepEqual(
      merged.map((x) => x.id),
      ["aud_demo_01", "aud_demo_02", "aud_demo_03"],
    );
    assert.equal(merged[1].occurredAt, SAMPLE_AUDIT_LOGS[1].occurredAt);
    assert.equal(prev.length, 2);
  });

  test("resolveAccountSummary 与 formatPermissionBadges 正确解析平台/商家视图且免疫原型链键", () => {
    const liveUser = {
      id: "usr_01",
      login: "merchant_owner",
      platformRoles: ["ADMIN", "CUSTOM_ROLE"],
      permissions: ["platform.audit.read", "toString"],
      merchants: [
        {
          id: "mer_a",
          name: "商家A",
          roles: ["MERCHANT_OWNER"],
          permissions: ["merchant.order.read"],
        },
        {
          id: "mer_b",
          name: "商家B",
          roles: ["MERCHANT_OPS"],
          permissions: ["merchant.listing.write"],
        },
      ],
    };

    const platformSummary = settingsModel.resolveAccountSummary({
      isPlatform: true,
      liveUser,
    });
    assert.equal(platformSummary.displayShopName, "易富路双板块交易平台");
    assert.deepEqual(platformSummary.activeRoles, ["系统管理员", "CUSTOM_ROLE"]);
    assert.deepEqual(platformSummary.activePermissions, [
      "platform.audit.read",
      "toString",
    ]);

    const merchantSummary = settingsModel.resolveAccountSummary({
      isPlatform: false,
      liveUser,
      merchantId: "mer_b",
      merchantName: "备用名称",
      shopInfo: { shopName: "义乌优选店铺" },
    });
    assert.equal(merchantSummary.displayShopName, "义乌优选店铺");
    assert.equal(merchantSummary.activeMerchant?.id, "mer_b");
    assert.deepEqual(merchantSummary.activePermissions, ["merchant.listing.write"]);

    const badges = settingsModel.formatPermissionBadges(
      ["platform.audit.read", "toString", "constructor"],
      { "platform.audit.read": "平台审计日志查看" },
    );
    assert.deepEqual(badges, [
      { code: "platform.audit.read", label: "平台审计日志查看" },
      { code: "toString", label: "toString" },
      { code: "constructor", label: "constructor" },
    ]);

    const piiDone = settingsModel.formatPiiReencryptNotice({
      reencrypted: 12,
      activeKeyId: "k2",
      batchLimit: 200,
      remainingUnencrypted: 0,
      remainingStaleKey: 0,
    });
    assert.equal(piiDone.tone, "success");
    assert.ok(piiDone.text.includes("已按密钥 k2 重加密 12 条记录"));

    const piiPending = settingsModel.formatPiiReencryptNotice({
      reencrypted: 200,
      activeKeyId: "k2",
      batchLimit: 200,
      remainingUnencrypted: 0,
      remainingStaleKey: 35,
    });
    assert.equal(piiPending.tone, "info");
    assert.equal(
      settingsModel.formatSystemJobsNotice({ expiredOrders: 3, deliveredEvents: 9 }),
      "巡检完成：超时关单 3 笔 · 消息投递 9 条",
    );
  });

  test("SettingsPage SSR 严格遵循平台管理员、普通平台员工与商家视角权限显隐边界", () => {
    const adminHtml = renderToStaticMarkup(
      createElement(SettingsPage, {
        isPlatform: true,
        access: ADMIN_A_ACCESS,
      }),
    );
    assert.ok(adminHtml.includes("系统设置"));
    assert.ok(adminHtml.includes("服务与外部通道运行状态"));
    assert.ok(adminHtml.includes("定时任务"));
    assert.ok(adminHtml.includes("敏感数据信封加密与密钥轮换 (AES-256-GCM)"));
    assert.ok(adminHtml.includes("平台操作日志"));
    assert.ok(adminHtml.includes("audit-toolbar-filters"));

    const limitedHtml = renderToStaticMarkup(
      createElement(SettingsPage, {
        isPlatform: true,
        access: LIMITED_PLATFORM_ACCESS,
      }),
    );
    assert.ok(!limitedHtml.includes("敏感数据信封加密与密钥轮换 (AES-256-GCM)"));
    assert.ok(limitedHtml.includes("暂无操作日志查看权限"));
    assert.ok(!limitedHtml.includes("audit-toolbar-filters"));
    assert.ok(limitedHtml.includes("仅系统管理员可执行后台巡检调度"));

    const merchantHtml = renderToStaticMarkup(
      createElement(SettingsPage, {
        isPlatform: false,
        merchantName: "清仓直营店",
        shopInfo: {
          shopName: "易富路自营仓",
          servicePhone: "400-888-1688",
          pickupAddress: "义乌国际商贸城一区 108 号",
        },
      }),
    );
    assert.ok(merchantHtml.includes("账号与店铺摘要"));
    assert.ok(merchantHtml.includes("当前店铺"));
    assert.ok(merchantHtml.includes("易富路自营仓"));
    assert.ok(merchantHtml.includes("400-888-1688"));
    assert.ok(merchantHtml.includes("义乌国际商贸城一区 108 号"));
    assert.ok(!merchantHtml.includes("服务与外部通道运行状态"));
    assert.ok(!merchantHtml.includes("平台操作日志"));
  });

  test("SettingsPage 跨操作人切换作用域时丢弃旧操作人进行中的 loadMoreAudit 响应并重载新作用域", async (t) => {
    const stalePage2 = createDeferred();
    let page1Calls = 0;

    t.mock.method(apiModule, "isLive", () => true);
    t.mock.method(globalThis, "fetch", async (url) => {
      const parsed = new URL(String(url), "http://localhost");
      const view = parsed.searchParams.get("view");
      const cursor = parsed.searchParams.get("cursor");

      if (parsed.pathname === "/api/health") {
        return jsonResponse({ data: { status: "UP", liveMode: true } });
      }
      if (parsed.pathname === "/api/admin/pii-encryption-status") {
        return jsonResponse({
          data: {
            sensitiveTypeCount: 10,
            unencryptedCount: 0,
            staleKeyCount: 0,
            activeKeyId: "k1",
            allowPlaintextRead: false,
            fullyEncrypted: true,
          },
        });
      }
      if (view === "audit" && !cursor) {
        page1Calls += 1;
        const tag = page1Calls === 1 ? "ADMIN_A_P1" : "ADMIN_B_P1";
        return jsonResponse({
          data: {
            items: [
              {
                id: `aud_${tag}`,
                version: 0,
                ownerId: page1Calls === 1 ? "usr_platform_admin_a" : "usr_platform_admin_b",
                merchantId: "mer_1",
                command: `CMD_${tag}`,
                targetType: "Merchant",
                targetId: `tgt_${tag}`,
                requestKey: `req_${tag}`,
                occurredAt: "2026-12-01 10:00:00",
              },
            ],
            nextCursor: page1Calls === 1 ? "cur_admin_a_2" : null,
          },
        });
      }
      if (view === "audit" && cursor === "cur_admin_a_2") {
        return stalePage2.promise;
      }
      return jsonResponse({ data: { items: [], nextCursor: null } });
    });

    const container = globalThis.document.createElement("div");
    globalThis.document.body.appendChild(container);
    const root = createRoot(container);
    const notifications = [];

    t.after(() => {
      act(() => root.unmount());
      if (container.parentNode) container.parentNode.removeChild(container);
    });

    act(() => {
      root.render(
        createElement(SettingsPage, {
          isPlatform: true,
          access: ADMIN_A_ACCESS,
          onNotify: (text, tone) => notifications.push({ text, tone }),
        }),
      );
    });
    await flushUi();

    assert.ok(container.textContent.includes("CMD_ADMIN_A_P1"));
    const loadMoreBtn = findButtons(container, "加载更多")[0];
    assert.ok(loadMoreBtn, "管理员 A 首屏应渲染加载更多按钮");
    act(() => clickReactButton(loadMoreBtn));
    await flushUi(2);

    // 管理员 A 游标加载尚未返回时切换为管理员 B（同样拥有 platform.audit.read）
    act(() => {
      root.render(
        createElement(SettingsPage, {
          isPlatform: true,
          access: ADMIN_B_ACCESS,
          onNotify: (text, tone) => notifications.push({ text, tone }),
        }),
      );
    });
    await flushUi();

    assert.ok(container.textContent.includes("CMD_ADMIN_B_P1"));
    assert.ok(!container.textContent.includes("CMD_ADMIN_A_P1"));

    // 延迟返回管理员 A 的过期第 2 页数据，绝不可追加到管理员 B 的列表或复活游标
    stalePage2.resolve(
      jsonResponse({
        data: {
          items: [
            {
              id: "aud_STALE_ADMIN_A_P2",
              version: 0,
              ownerId: "usr_platform_admin_a",
              merchantId: "mer_1",
              command: "CMD_STALE_ADMIN_A_P2",
              targetType: "Merchant",
              targetId: "tgt_stale_a2",
              requestKey: "req_stale_a2",
              occurredAt: "2026-12-01 09:00:00",
            },
          ],
          nextCursor: "cur_stale_a3",
        },
      }),
    );
    await flushUi();

    assert.ok(
      !container.textContent.includes("CMD_STALE_ADMIN_A_P2"),
      "旧操作人的延迟游标响应绝不可污染新操作人的审计日志列表",
    );
    assert.equal(findButtons(container, "加载更多").length, 0);
    assert.equal(notifications.length, 0);
  });
});
