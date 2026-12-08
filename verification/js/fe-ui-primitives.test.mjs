import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { createServer, createServerModuleRunner } = await import(
  pathToFileURL(admin.resolve("vite"))
);
const reactPlugin = (
  await import(pathToFileURL(admin.resolve("@vitejs/plugin-react")))
).default;
const { act, createElement } = admin("react");
const { createRoot } = admin("react-dom/client");
const { renderToStaticMarkup } = admin("react-dom/server");

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const adminWebRoot = path.join(repoRoot, "clients/admin-web");
const componentsRoot = path.join(adminWebRoot, "src/components");

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
}

class FakeNode extends EventTarget {
  constructor(nodeType, ownerDocument) {
    super();
    this.nodeType = nodeType;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
    this._nodeValue = "";
  }
  get firstChild() { return this.childNodes[0] ?? null; }
  get lastChild() { return this.childNodes[this.childNodes.length - 1] ?? null; }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
  }
  get previousSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx > 0 ? this.parentNode.childNodes[idx - 1] : null;
  }
  get nodeValue() { return this._nodeValue; }
  set nodeValue(val) { this._nodeValue = val == null ? "" : String(val); }
  get textContent() {
    if (this.nodeType === 3 || this.nodeType === 8) return this._nodeValue;
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(val) {
    if (this.nodeType === 3 || this.nodeType === 8) {
      this._nodeValue = val == null ? "" : String(val);
      return;
    }
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    if (val != null && String(val) !== "") {
      this.appendChild(this.ownerDocument.createTextNode(String(val)));
    }
  }
  appendChild(child) {
    if (child.nodeType === 11) {
      for (const item of [...child.childNodes]) this.appendChild(item);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  insertBefore(child, before) {
    if (!before) return this.appendChild(child);
    if (child.nodeType === 11) {
      for (const item of [...child.childNodes]) this.insertBefore(item, before);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    const idx = this.childNodes.indexOf(before);
    child.parentNode = this;
    if (idx < 0) this.childNodes.push(child);
    else this.childNodes.splice(idx, 0, child);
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
  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
}

class FakeElement extends FakeNode {
  constructor(tagName, ownerDocument, namespaceURI = "http://www.w3.org/1999/xhtml") {
    super(1, ownerDocument);
    this.tagName = namespaceURI === "http://www.w3.org/1999/xhtml" ? tagName.toUpperCase() : tagName;
    this.nodeName = this.tagName;
    this.namespaceURI = namespaceURI;
    this._attrs = new Map();
    this.style = {};
    this.value = "";
    this.checked = false;
    this.disabled = false;
    this.isContentEditable = false;
    this.tabIndex = -1;
  }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get className() { return this._attrs.get("class") ?? ""; }
  set className(val) { this._attrs.set("class", val == null ? "" : String(val)); }
  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this.ownerDocument?.documentElement) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  getClientRects() { return [{ width: 100, height: 24 }]; }
  setAttribute(name, value) {
    const key = String(name).toLowerCase();
    const str = String(value);
    this._attrs.set(key, str);
    if (key === "disabled") this.disabled = true;
    if (key === "value") this.value = str;
    if (key === "tabindex") this.tabIndex = Number(str);
  }
  getAttribute(name) {
    const key = String(name).toLowerCase();
    return this._attrs.has(key) ? this._attrs.get(key) : null;
  }
  hasAttribute(name) {
    return this._attrs.has(String(name).toLowerCase());
  }
  removeAttribute(name) {
    const key = String(name).toLowerCase();
    this._attrs.delete(key);
    if (key === "disabled") this.disabled = false;
  }
  querySelectorAll() {
    return findElements(this, (el) => {
      if (el.disabled) return false;
      if (["BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(el.tagName)) return true;
      if (el.tagName === "A" && el.hasAttribute("href")) return true;
      return el.hasAttribute("tabindex") && el.getAttribute("tabindex") !== "-1";
    });
  }
  querySelector() {
    return this.querySelectorAll()[0] ?? null;
  }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  select() {}
  blur() {
    if (this.ownerDocument?.activeElement === this) {
      this.ownerDocument.activeElement = this.ownerDocument.body;
    }
  }
}

function findElements(root, predicate, out = []) {
  for (const child of root.childNodes) {
    if (child.nodeType === 1) {
      if (predicate(child)) out.push(child);
      findElements(child, predicate, out);
    }
  }
  return out;
}

function findOne(root, predicate, label) {
  const hits = findElements(root, predicate);
  assert.ok(hits.length > 0, `未找到目标元素: ${label}`);
  return hits[0];
}

function getReactProps(el) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? el[key] : null;
}

async function clickEl(el) {
  await act(async () => {
    const props = getReactProps(el);
    if (props?.onClick) {
      props.onClick({ preventDefault() {}, stopPropagation() {}, target: el, currentTarget: el });
    }
    await flushMicrotasks();
  });
}

async function focusEl(el) {
  await act(async () => {
    el.focus();
    const props = getReactProps(el);
    if (props?.onFocus) {
      props.onFocus({ target: el, currentTarget: el });
    }
    await flushMicrotasks();
  });
}

async function changeValue(el, nextValue) {
  await act(async () => {
    el.value = nextValue;
    const props = getReactProps(el);
    if (props?.onChange) {
      props.onChange({ target: el, currentTarget: el, preventDefault() {}, stopPropagation() {} });
    }
    await flushMicrotasks();
  });
}

async function keyDownEl(el, key, opts = {}) {
  let prevented = false;
  await act(async () => {
    const props = getReactProps(el);
    if (props?.onKeyDown) {
      props.onKeyDown({
        key,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        ...opts,
        target: el,
        currentTarget: el,
        preventDefault() { prevented = true; },
        stopPropagation() {},
      });
    }
    await flushMicrotasks();
  });
  return prevented;
}

async function dispatchWindowKeyDown(host, key, opts = {}) {
  let prevented = false;
  await act(async () => {
    const ev = new Event("keydown");
    Object.assign(ev, {
      key,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      ...opts,
      preventDefault() { prevented = true; },
      stopPropagation() {},
    });
    host.dispatchEvent(ev);
    await flushMicrotasks();
  });
  return prevented;
}

function installFakeDom(t) {
  const doc = new FakeNode(9, null);
  doc.ownerDocument = doc;
  const host = new EventTarget();
  host.document = doc;
  host.setTimeout = setTimeout;
  host.clearTimeout = clearTimeout;
  host.requestAnimationFrame = (cb) => {
    cb(0);
    return 1;
  };
  host.cancelAnimationFrame = () => {};
  host.getComputedStyle = () => ({ display: "block", visibility: "visible" });
  host.HTMLIFrameElement = class {};
  host.Node = FakeNode;
  host.Element = FakeElement;
  host.HTMLElement = FakeElement;
  host.SVGElement = FakeElement;
  host.Event = Event;
  doc.defaultView = host;
  doc.activeElement = null;
  doc.createElement = (tag) => new FakeElement(tag, doc);
  doc.createElementNS = (ns, tag) => new FakeElement(tag, doc, ns);
  doc.createTextNode = (text) => { const n = new FakeNode(3, doc); n.nodeValue = text; return n; };
  doc.createComment = (text) => { const n = new FakeNode(8, doc); n.nodeValue = text; return n; };
  doc.createDocumentFragment = () => new FakeNode(11, doc);
  doc.documentElement = doc.createElement("html");
  doc.body = doc.createElement("body");
  doc.documentElement.appendChild(doc.body);
  const container = doc.createElement("div");
  doc.body.appendChild(container);

  const keys = [
    "window", "document", "Node", "Element", "HTMLElement",
    "SVGElement", "IS_REACT_ACT_ENVIRONMENT",
  ];
  const saved = keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  Object.defineProperty(globalThis, "window", { configurable: true, value: host });
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  Object.defineProperty(globalThis, "Node", { configurable: true, value: FakeNode });
  Object.defineProperty(globalThis, "Element", { configurable: true, value: FakeElement });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: FakeElement });
  Object.defineProperty(globalThis, "SVGElement", { configurable: true, value: FakeElement });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const roots = [];
  t.after(() => {
    for (const root of roots) act(() => root.unmount());
    for (const [k, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });

  return {
    host,
    doc,
    container,
    async mount(el) {
      const root = createRoot(container);
      roots.push(root);
      await act(async () => {
        root.render(el);
        await flushMicrotasks();
      });
      return {
        async rerender(nextEl) {
          await act(async () => {
            root.render(nextEl);
            await flushMicrotasks();
          });
        },
        async unmount() {
          await act(async () => {
            root.unmount();
            await flushMicrotasks();
          });
        },
      };
    },
  };
}

let viteServer;
let runner;
let uiMod;
let overlaysMod;

describe("P4-11 前端基础组件库（ui.tsx 与 Overlays.tsx）无损模块化拆解回归", () => {
  before(async () => {
    viteServer = await createServer({
      root: adminWebRoot,
      configFile: false,
      plugins: [reactPlugin()],
      server: { middlewareMode: true, hmr: false, ws: false },
      optimizeDeps: { noDiscovery: true },
      logLevel: "error",
    });
    runner = createServerModuleRunner(viteServer.environments.ssr);
    uiMod = await runner.import("/src/components/ui.tsx");
    overlaysMod = await runner.import("/src/components/Overlays.tsx");
  });

  after(async () => {
    if (runner) await runner.close();
    if (viteServer) await viteServer.close();
  });

  test("ui.tsx 与 Overlays.tsx 保持薄入口导出完整性，子模块行数与架构约束全部达标", () => {
    const expectedUiExports = [
      "Avatar",
      "CopyId",
      "EmptyState",
      "Icon",
      "PERMISSION_LABELS",
      "PageTitle",
      "Panel",
      "QueryErrorBanner",
      "QuickSearchBar",
      "SellerTypeBadge",
      "Shell",
      "StatCard",
      "StatusBadge",
      "Toasts",
      "canSeeSection",
      "formatCategories",
      "formatCategory",
      "inferStatusBadgeTone",
      "isEditableElement",
      "money",
      "sellerTypeFullLabel",
      "sellerTypeLabel",
      "shortCode",
      "shortId",
    ];
    for (const sym of expectedUiExports) {
      assert.ok(sym in uiMod && uiMod[sym] !== undefined, `ui.tsx 缺少预期导出符号: ${sym}`);
    }

    const expectedOverlayExports = [
      "AccountQuickPickBar",
      "CopyTextButton",
      "DirtyCloseConfirmBar",
      "Drawer",
      "ImageLightbox",
      "ModalDialog",
      "PdfUploadCard",
      "PermissionMatrix",
      "Popconfirm",
      "PresetReasonPills",
      "SellerTypeRadioGroup",
      "hasOpenOverlay",
      "useOverlayLayer",
    ];
    for (const sym of expectedOverlayExports) {
      assert.ok(sym in overlaysMod && overlaysMod[sym] !== undefined, `Overlays.tsx 缺少预期导出符号: ${sym}`);
    }

    // 检查入口 barrel 行数 <= 120，且所有子模块 <= 350、零内联 style={{、零反向导入 barrel
    const uiLines = fs.readFileSync(path.join(componentsRoot, "ui.tsx"), "utf8").split(/\r?\n/).length;
    const overlaysLines = fs.readFileSync(path.join(componentsRoot, "Overlays.tsx"), "utf8").split(/\r?\n/).length;
    assert.ok(uiLines <= 120, `ui.tsx 应收敛至 <= 120 行，实际 ${uiLines} 行`);
    assert.ok(overlaysLines <= 120, `Overlays.tsx 应收敛至 <= 120 行，实际 ${overlaysLines} 行`);

    for (const subDir of ["ui", "overlays"]) {
      const dirAbs = path.join(componentsRoot, subDir);
      const entries = fs.readdirSync(dirAbs).filter((f) => f.endsWith(".tsx") || f.endsWith(".ts"));
      assert.ok(entries.length >= 3, `${subDir}/ 应包含拆分后的子模块`);
      for (const file of entries) {
        const src = fs.readFileSync(path.join(dirAbs, file), "utf8");
        const lines = src.split(/\r?\n/).length;
        assert.ok(lines <= 350, `${subDir}/${file} 行数应 <= 350，实际 ${lines} 行`);
        assert.ok(!src.includes("style={{"), `${subDir}/${file} 严禁使用内联 style={{}}`);
        assert.ok(
          !/from\s+["']\.\.\/(?:ui|Overlays)["']/.test(src),
          `${subDir}/${file} 严禁反向导入 ../ui 或 ../Overlays`,
        );
      }
    }
  });

  test("inferStatusBadgeTone 准确推导五类语义色，StatusBadge/SellerTypeBadge/QueryErrorBanner 渲染正确", async (t) => {
    const { inferStatusBadgeTone, StatusBadge, SellerTypeBadge, QueryErrorBanner } = uiMod;

    // 显式 tone 覆盖优先
    assert.equal(inferStatusBadgeTone("付款异常", "blue"), "blue");
    // "已退回" 优先于红/橙
    assert.equal(inferStatusBadgeTone("已退回原路径"), "green");
    // 红色异常类
    for (const s of ["付款异常", "售后中", "审核驳回", "已暂停", "存在差异", "执行失败", "已停用", "REJECTED", "SUSPENDED", "PAYMENT_EXCEPTION", "ABNORMAL"]) {
      assert.equal(inferStatusBadgeTone(s), "red", `预期 ${s} -> red`);
    }
    // 橙色待处理类
    for (const s of ["待审核", "平台介入中", "处理中", "退款中", "关单核实中", "PENDING_REVIEW", "REQUESTED", "EXECUTING", "CLOSING"]) {
      assert.equal(inferStatusBadgeTone(s), "orange", `预期 ${s} -> orange`);
    }
    // 绿色正常/完成类
    for (const s of ["已完成", "经营中", "在售", "账单一致", "已到账", "已开票", "已同步", "启用", "PUBLISHED", "ACTIVE", "SUCCEEDED", "VERIFIED"]) {
      assert.equal(inferStatusBadgeTone(s), "green", `预期 ${s} -> green`);
    }
    // 蓝色履约中类
    for (const s of ["部分发货", "已发货", "配送中"]) {
      assert.equal(inferStatusBadgeTone(s), "blue", `预期 ${s} -> blue`);
    }
    // 灰色兜底类
    assert.equal(inferStatusBadgeTone("已关闭"), "gray");
    assert.equal(inferStatusBadgeTone("UNKNOWN_STATE"), "gray");

    // StatusBadge 将产品英文枚举转换为中文文案并带语义 class
    const badgeHtml = renderToStaticMarkup(createElement(StatusBadge, { status: "PUBLISHED" }));
    assert.match(badgeHtml, /class="status status-green"/);
    assert.ok(badgeHtml.includes("已上架") || badgeHtml.includes("PUBLISHED"));

    // SellerTypeBadge 三种有效类型与非法类型空渲染
    const selfHtml = renderToStaticMarkup(createElement(SellerTypeBadge, { sellerType: "SELF_OPERATED" }));
    assert.match(selfHtml, /seller-self/);
    assert.match(selfHtml, /自营/);
    assert.equal(renderToStaticMarkup(createElement(SellerTypeBadge, { sellerType: "INVALID" })), "");

    // QueryErrorBanner 交互与三类错误文案
    assert.equal(renderToStaticMarkup(createElement(QueryErrorBanner, { error: "   " })), "");
    const unauthHtml = renderToStaticMarkup(
      createElement(QueryErrorBanner, { error: { kind: "unauthorized", message: "401" } }),
    );
    assert.match(unauthHtml, /登录会话已失效/);
    const forbiddenHtml = renderToStaticMarkup(
      createElement(QueryErrorBanner, { error: { kind: "forbidden", message: "403" } }),
    );
    assert.match(forbiddenHtml, /暂无该模块访问权限/);

    const env = installFakeDom(t);
    let retried = 0;
    await env.mount(
      createElement(QueryErrorBanner, {
        error: { kind: "network", message: "服务暂不可用" },
        title: "订单加载失败",
        onRetry: () => { retried += 1; },
      }),
    );
    assert.match(env.container.textContent, /订单加载失败：服务暂不可用/);
    const retryBtn = findOne(env.container, (el) => el.tagName === "BUTTON", "重试按钮");
    await clickEl(retryBtn);
    assert.equal(retried, 1);
  });

  test("isEditableElement 准确识别表单输入元素，QuickSearchBar 支持权限过滤与键盘直达", async (t) => {
    const env = installFakeDom(t);
    const { isEditableElement, QuickSearchBar } = uiMod;

    assert.equal(isEditableElement(null), false);
    assert.equal(isEditableElement(env.doc.createElement("div")), false);
    assert.equal(isEditableElement(env.doc.createElement("input")), true);
    assert.equal(isEditableElement(env.doc.createElement("textarea")), true);
    assert.equal(isEditableElement(env.doc.createElement("select")), true);
    const editableDiv = env.doc.createElement("div");
    editableDiv.isContentEditable = true;
    assert.equal(isEditableElement(editableDiv), true);

    const navigated = [];
    const selected = [];
    const fullAccess = {
      kind: "authenticated",
      scope: "platform",
      userId: "usr_admin_1",
      platformRoles: ["PLATFORM_ADMIN"],
      permissions: [
        "platform.catalog.manage",
        "platform.order.read",
        "platform.merchant.review",
      ],
      memberMerchantIds: [],
    };
    await env.mount(
      createElement(QuickSearchBar, {
        workspace: "platform",
        access: fullAccess,
        products: [
          {
            id: "prod_1",
            title: "特厚封箱胶带 60mm",
            skuCode: "SKU-TAPE-60",
            category: "PACKAGING",
            merchantName: "浙江自营仓",
            price: 18.5,
            mode: "wholesale",
          },
        ],
        orders: [
          {
            id: "ord_1001",
            buyer: "杭州百货批发",
            item: "特厚封箱胶带 60mm",
            merchant: "浙江自营仓",
            amount: 370,
            status: "待发货",
          },
        ],
        merchants: [
          {
            id: "mer_1",
            name: "浙江自营仓",
            category: ["PACKAGING"],
            products: 12,
          },
        ],
        onNavigate: (sec) => navigated.push(sec),
        onSelectSearch: (sec, kw) => selected.push([sec, kw]),
      }),
    );

    const input = findOne(env.container, (el) => el.tagName === "INPUT", "搜索输入框");
    await focusEl(input);
    await changeValue(input, "胶带");

    const options = findElements(env.container, (el) => el.getAttribute("role") === "option");
    assert.equal(options.length, 2, "应命中商品与订单两条记录");

    // ArrowDown 切换至第二条（订单）后 Enter 确认直达
    await keyDownEl(input, "ArrowDown");
    await keyDownEl(input, "Enter");
    assert.deepEqual(selected, [["orders", "ord_1001"]]);
    assert.deepEqual(navigated, ["orders"]);
    assert.equal(input.value, "");
  });

  test("Shell 渲染导航壳层、待办角标、#market 入口及账号工作台切换菜单", async (t) => {
    const env = installFakeDom(t);
    const { Shell } = uiMod;
    const sectionChanges = [];
    const workspaceChanges = [];
    let logoutCount = 0;

    const fullAccess = {
      kind: "authenticated",
      scope: "platform",
      userId: "usr_admin_1",
      platformRoles: ["PLATFORM_ADMIN"],
      permissions: [
        "platform.order.read",
        "platform.merchant.review",
      ],
      memberMerchantIds: ["mer_1"],
    };

    await env.mount(
      createElement(
        Shell,
        {
          workspace: "platform",
          section: "dashboard",
          access: fullAccess,
          userName: "平台管理员",
          userRoleLabel: "超级管理员 / 财务复核",
          pendingCounts: { orders: 7, merchants: 2 },
          availableWorkspaces: ["platform", "merchant", "buyer"],
          onWorkspaceChange: (ws) => workspaceChanges.push(ws),
          onSectionChange: (sec) => sectionChanges.push(sec),
          onLogout: () => { logoutCount += 1; },
        },
        createElement("div", { className: "test-slot" }, "主内容区"),
      ),
    );

    // 验证 #market 跳转链接与主内容插槽
    const marketLink = findOne(
      env.container,
      (el) => el.tagName === "A" && el.getAttribute("href") === "#market",
      "逛采购商城链接",
    );
    assert.match(marketLink.textContent, /逛采购商城/);
    assert.match(env.container.textContent, /主内容区/);
    assert.match(env.container.textContent, /7/);

    // 展开账号菜单并切换工作台、退出登录
    const avatarBtn = findOne(
      env.container,
      (el) => el.tagName === "BUTTON" && el.getAttribute("aria-label") === "账号与工作台菜单",
      "账号菜单按钮",
    );
    await clickEl(avatarBtn);
    const merchantSwitch = findOne(
      env.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("商家工作台"),
      "切换商家工作台按钮",
    );
    await clickEl(merchantSwitch);
    assert.deepEqual(workspaceChanges, ["merchant"]);

    await clickEl(avatarBtn);
    const logoutBtn = findOne(
      env.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("退出当前账号"),
      "退出当前账号按钮",
    );
    await clickEl(logoutBtn);
    assert.equal(logoutCount, 1);
  });

  test("Drawer 与 ModalDialog 正确维护 overlayStack、拦截未保存关闭并在释放后清空栈", async (t) => {
    const env = installFakeDom(t);
    const { Drawer, ModalDialog, Popconfirm, hasOpenOverlay } = overlaysMod;

    assert.equal(hasOpenOverlay(), false);
    let drawerClosed = 0;

    const mounted = await env.mount(
      createElement(
        Drawer,
        {
          open: true,
          title: "编辑商品规格",
          dirty: true,
          busy: false,
          onClose: () => { drawerClosed += 1; },
        },
        createElement("p", null, "表单内容"),
      ),
    );

    assert.equal(hasOpenOverlay(), true, "打开 Drawer 后 hasOpenOverlay 应为 true");

    // 按 Escape 在 dirty=true 时应触发未保存确认条而非直接关闭
    await dispatchWindowKeyDown(env.host, "Escape");
    assert.equal(drawerClosed, 0);
    assert.match(env.container.textContent, /尚未提交保存/);

    // 点击「继续编辑」收起确认条
    const keepBtn = findOne(
      env.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("继续编辑"),
      "继续编辑按钮",
    );
    await clickEl(keepBtn);
    assert.ok(!env.container.textContent.includes("尚未提交保存"));

    // 再次点击关闭并选择「放弃修改」
    const closeBtn = findOne(
      env.container,
      (el) => el.tagName === "BUTTON" && el.getAttribute("aria-label") === "关闭抽屉面板",
      "抽屉关闭按钮",
    );
    await clickEl(closeBtn);
    const discardBtn = findOne(
      env.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("放弃修改"),
      "放弃修改按钮",
    );
    await clickEl(discardBtn);
    assert.equal(drawerClosed, 1);

    // 切换为 ModalDialog 并验证 busy=true 阻断关闭、busy=false Escape 正常关闭
    let modalClosed = 0;
    await mounted.rerender(
      createElement(
        ModalDialog,
        {
          open: true,
          title: "审核确认",
          busy: true,
          onClose: () => { modalClosed += 1; },
        },
        createElement("p", null, "弹窗主体"),
      ),
    );
    assert.equal(hasOpenOverlay(), true);
    await dispatchWindowKeyDown(env.host, "Escape");
    assert.equal(modalClosed, 0, "busy=true 时 Escape 不应关闭弹窗");

    await mounted.rerender(
      createElement(
        ModalDialog,
        {
          open: true,
          title: "审核确认",
          busy: false,
          onClose: () => { modalClosed += 1; },
        },
        createElement("p", null, "弹窗主体"),
      ),
    );
    await dispatchWindowKeyDown(env.host, "Escape");
    assert.equal(modalClosed, 1, "busy=false 时 Escape 应关闭弹窗");

    // 验证 Popconfirm 异步确认并释放 overlayStack
    let confirmed = 0;
    await mounted.rerender(
      createElement(
        Popconfirm,
        {
          title: "确认下架该商品？",
          confirmText: "确认下架",
          danger: true,
          onConfirm: async () => { confirmed += 1; },
        },
        "下架",
      ),
    );
    assert.equal(hasOpenOverlay(), false);
    const triggerBtn = findOne(
      env.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("下架"),
      "Popconfirm 触发按钮",
    );
    await clickEl(triggerBtn);
    assert.equal(hasOpenOverlay(), true);
    const confirmBtn = findOne(
      env.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("确认下架"),
      "Popconfirm 确认按钮",
    );
    await clickEl(confirmBtn);
    assert.equal(confirmed, 1);
    assert.equal(hasOpenOverlay(), false);

    await mounted.unmount();
    assert.equal(hasOpenOverlay(), false);
  });
});
