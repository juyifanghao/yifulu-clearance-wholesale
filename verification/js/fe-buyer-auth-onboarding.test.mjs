import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, before, describe, test } from "node:test";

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

const adminWebRoot = fileURLToPath(
  new URL("../../clients/admin-web", import.meta.url),
);

async function flushMicrotasks(rounds = 10) {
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
  }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get className() { return this._attrs.get("class") ?? ""; }
  set className(val) { this._attrs.set("class", val == null ? "" : String(val)); }
  setAttribute(name, value) {
    const key = String(name).toLowerCase();
    const str = String(value);
    this._attrs.set(key, str);
    if (key === "disabled") this.disabled = true;
    if (key === "value") this.value = str;
    if (key === "type") this.type = str;
  }
  getAttribute(name) {
    const key = String(name).toLowerCase();
    return this._attrs.has(key) ? this._attrs.get(key) : null;
  }
  removeAttribute(name) {
    const key = String(name).toLowerCase();
    this._attrs.delete(key);
    if (key === "disabled") this.disabled = false;
  }
  focus() {}
  blur() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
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
  assert.ok(hits.length > 0, `Expected element: ${label}`);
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

async function submitForm(formEl) {
  await act(async () => {
    const props = getReactProps(formEl);
    assert.ok(props?.onSubmit, "expected form onSubmit");
    props.onSubmit({ preventDefault() {}, stopPropagation() {}, target: formEl, currentTarget: formEl });
    await flushMicrotasks();
  });
}

function installFakeDom(t) {
  const storageMap = new Map([["yifulu.market.console.token", "tok_buyer_auth"]]);
  const doc = new FakeNode(9, null);
  doc.ownerDocument = doc;
  const host = new EventTarget();
  host.document = doc;
  host.location = { hash: "#market", href: "http://localhost/#market", pathname: "/", search: "" };
  host.history = { pushState: () => {}, replaceState: () => {} };
  host.setTimeout = setTimeout;
  host.clearTimeout = clearTimeout;
  host.HTMLIFrameElement = class {};
  host.Node = FakeNode;
  host.Element = FakeElement;
  host.HTMLElement = FakeElement;
  host.SVGElement = FakeElement;
  host.Event = Event;
  host.CustomEvent = CustomEvent;
  host.sessionStorage = {
    getItem: (k) => storageMap.get(k) ?? null,
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
    clear: () => storageMap.clear(),
  };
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

  const origCreateURL = URL.createObjectURL;
  const origRevokeURL = URL.revokeObjectURL;
  URL.createObjectURL = () => "blob:mock-qual-img";
  URL.revokeObjectURL = () => {};

  const keys = [
    "window", "document", "sessionStorage",
    "Node", "Element", "HTMLElement", "SVGElement", "IS_REACT_ACT_ENVIRONMENT",
  ];
  const saved = keys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  Object.defineProperty(globalThis, "window", { configurable: true, value: host });
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: host.sessionStorage });
  Object.defineProperty(globalThis, "Node", { configurable: true, value: FakeNode });
  Object.defineProperty(globalThis, "Element", { configurable: true, value: FakeElement });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: FakeElement });
  Object.defineProperty(globalThis, "SVGElement", { configurable: true, value: FakeElement });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const roots = [];
  t.after(() => {
    for (const root of roots) act(() => root.unmount());
    URL.createObjectURL = origCreateURL;
    URL.revokeObjectURL = origRevokeURL;
    for (const [k, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });

  return {
    container,
    async mount(el) {
      const root = createRoot(container);
      roots.push(root);
      await act(async () => {
        root.render(el);
        await flushMicrotasks();
      });
      return root;
    },
  };
}

describe("Buyer.tsx auth, onboarding, and F-LC-03 merchant resubmit characterization", () => {
  let viteServer;
  let moduleRunner;
  let api;
  let StorefrontAuthModal;
  let StorefrontOpenShopModal;
  let LiveLogin;
  let LiveOnboarding;
  let BuyerApp;
  let InvoiceActionDrawer;
  let prevLive;

  before(async () => {
    prevLive = process.env.VITE_LIVE_MODE;
    process.env.VITE_LIVE_MODE = "true";
    viteServer = await createServer({
      root: adminWebRoot,
      configFile: false,
      logLevel: "silent",
      plugins: [reactPlugin()],
      server: { middlewareMode: true, ws: false },
      appType: "custom",
      optimizeDeps: { noDiscovery: true },
    });
    moduleRunner = createServerModuleRunner(viteServer.environments.ssr);
    const apiMod = await moduleRunner.import("/src/services/api.ts");
    api = apiMod.api;
    const buyerMod = await moduleRunner.import("/src/pages/Buyer.tsx");
    StorefrontAuthModal = buyerMod.StorefrontAuthModal;
    StorefrontOpenShopModal = buyerMod.StorefrontOpenShopModal;
    LiveLogin = buyerMod.LiveLogin;
    LiveOnboarding = buyerMod.LiveOnboarding;
    BuyerApp = buyerMod.BuyerApp;
    const invoiceDrawerMod = await moduleRunner.import(
      "/src/pages/finance/invoices/InvoiceActionDrawer.tsx",
    );
    InvoiceActionDrawer = invoiceDrawerMod.InvoiceActionDrawer;
  });

  after(async () => {
    if (moduleRunner) await moduleRunner.close();
    if (viteServer) await viteServer.close();
    if (prevLive === undefined) delete process.env.VITE_LIVE_MODE;
    else process.env.VITE_LIVE_MODE = prevLive;
  });

  test("StorefrontAuthModal supports demo quick accounts, register validation, and login/register submission", async (t) => {
    const dom = installFakeDom(t);
    const logins = [];
    const registeredCalls = [];

    t.mock.method(api, "health", async () => ({ status: "ok", liveMode: false }));
    t.mock.method(api, "register", async (login, pwd) => {
      registeredCalls.push({ login, pwd });
      return { token: "tok_reg" };
    });
    t.mock.method(api, "me", async () => ({
      id: "u_new",
      login: "buyer_alpha",
      platformRoles: [],
      permissions: [],
      merchants: [],
    }));

    await dom.mount(
      createElement(StorefrontAuthModal, {
        open: true,
        initialMode: "login",
        promptText: "请先登录后下单",
        onClose: () => {},
        onLoggedIn: (u, reg) => logins.push({ u, reg }),
      }),
    );

    assert.match(dom.container.textContent, /请先登录后下单/);
    assert.match(dom.container.textContent, /一键生成体验买家号并登录/);

    // Switch to register tab and test validation (wx_ prefix & short password)
    const regTab = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent === "免费注册",
      "register tab",
    );
    await clickEl(regTab);

    const inputs = findElements(dom.container, (el) => el.tagName === "INPUT");
    const [loginInput, pwdInput, confirmInput] = inputs;
    assert.equal(loginInput.getAttribute("maxlength"), "80");
    assert.equal(pwdInput.getAttribute("maxlength"), "200");
    assert.equal(confirmInput.getAttribute("maxlength"), "200");

    await changeValue(loginInput, "wx_forbidden");
    await changeValue(pwdInput, "StrongPass_2026!");
    await changeValue(confirmInput, "StrongPass_2026!");
    const form = findOne(dom.container, (el) => el.tagName === "FORM", "auth form");
    await submitForm(form);
    assert.match(dom.container.textContent, /账号名不能使用系统保留前缀（wx_、deleted_、demo_ 等）或保留名称/);

    // Typing clears stale inline error (#351)
    await changeValue(loginInput, "_bad_prefix");
    assert.equal(findElements(dom.container, (el) => el.className.includes("sf-inline-alert")).length, 0);
    await submitForm(form);
    assert.match(dom.container.textContent, /账号名请使用 3~80 位字母、数字、下划线、点号或中划线（须以字母或数字开头）/);

    await changeValue(loginInput, "Buyer_Alpha");
    await changeValue(pwdInput, "short");
    await submitForm(form);
    assert.match(dom.container.textContent, /密码请至少设置 12 位字符/);

    // Weak passwords rejected client-side before network (#351)
    for (const weakPwd of ["111111111111", "aaaaaaaaaaaa", "123456789012", "abcdefghijkl"]) {
      await changeValue(pwdInput, weakPwd);
      await changeValue(confirmInput, weakPwd);
      await submitForm(form);
      assert.match(dom.container.textContent, /密码过于简单，不能使用全相同或连续递增\/递减字符/);
    }
    assert.equal(registeredCalls.length, 0);

    await changeValue(pwdInput, "StrongPass_2026!");
    await changeValue(confirmInput, "Mismatch_2026!");
    await submitForm(form);
    assert.match(dom.container.textContent, /两次输入的密码不一致/);

    await changeValue(confirmInput, "StrongPass_2026!");
    await submitForm(form);
    assert.equal(registeredCalls.length, 1);
    assert.equal(registeredCalls[0].login, "buyer_alpha");
    assert.equal(logins.length, 1);
    assert.equal(logins[0].reg, true);
  });

  test("StorefrontOpenShopModal preserves F-LC-03 merchant.resubmit semantics (reuses qualificationRef, omits legalName)", async (t) => {
    const dom = installFakeDom(t);
    const commands = [];
    const appliedUsers = [];

    t.mock.method(api, "loadCategories", async () => [
      { code: "GENERAL", name: "日用百货" },
      { code: "PACKAGING", name: "包装耗材" },
    ]);
    t.mock.method(api, "resource", async (kind, id) => {
      assert.equal(kind, "merchants");
      assert.equal(id, "mer_rej_1");
      return {
        id: "mer_rej_1",
        legalName: "金华源头包装厂",
        categories: ["PACKAGING"],
        qualificationRef: "ev_old_qual_99",
        reason: "营业执照照片边缘模糊",
      };
    });
    t.mock.method(api, "runCommand", async (cmd, payload) => {
      commands.push({ cmd, payload });
      return {};
    });
    t.mock.method(api, "me", async () => ({
      id: "u_owner",
      login: "owner_1",
      platformRoles: [],
      permissions: [],
      merchants: [{ id: "mer_rej_1", name: "金华源头包装厂", state: "APPLIED", owner: true }],
    }));

    await dom.mount(
      createElement(StorefrontOpenShopModal, {
        open: true,
        user: {
          id: "u_owner",
          login: "owner_1",
          platformRoles: [],
          permissions: [],
          merchants: [{ id: "mer_rej_1", name: "金华源头包装厂", state: "REJECTED", owner: true }],
        },
        onClose: () => {},
        onApplied: (u) => appliedUsers.push(u),
        onNotify: () => {},
      }),
    );

    assert.match(dom.container.textContent, /审核意见：营业执照照片边缘模糊/);
    const nameInput = findOne(
      dom.container,
      (el) => el.tagName === "INPUT" && (el.type === "text" || el.getAttribute("type") === "text"),
      "legalName input",
    );
    assert.equal(nameInput.disabled, true);
    assert.equal(nameInput.value, "金华源头包装厂");

    // Submit without uploading a new license file -> reuses ev_old_qual_99 and sends exact F-LC-03 payload
    const form = findOne(dom.container, (el) => el.tagName === "FORM", "apply form");
    await submitForm(form);

    assert.equal(commands.length, 1);
    assert.equal(commands[0].cmd, "merchant.resubmit");
    assert.deepEqual(commands[0].payload, {
      merchantId: "mer_rej_1",
      qualificationRef: "ev_old_qual_99",
      categories: ["PACKAGING"],
    });
    assert.equal("legalName" in commands[0].payload, false);
    assert.equal(appliedUsers.length, 1);
  });

  test("LiveLogin, LiveOnboarding (Mode-A self-operated & refreshAccess), and BuyerApp keep backward-compatible behavior", async (t) => {
    const dom = installFakeDom(t);
    const notices = [];
    const switched = [];

    t.mock.method(api, "health", async () => ({ status: "ok", liveMode: true }));
    t.mock.method(api, "me", async () => ({
      id: "u_staff_1",
      login: "staff_alice",
      platformRoles: [],
      permissions: [],
      merchants: [],
      suppliers: [],
    }));

    const root = await dom.mount(
      createElement(LiveLogin, {
        onLoggedIn: () => {},
        onGoStorefront: () => {},
      }),
    );
    assert.match(dom.container.textContent, /卖家中心与平台运营工作台/);

    await act(async () => {
      root.render(
        createElement(LiveOnboarding, {
          user: {
            id: "u_staff_1",
            login: "staff_alice",
            platformRoles: [],
            permissions: [],
            merchants: [{ id: "m_r", name: "被驳回主体", state: "REJECTED", owner: true }],
          },
          allowMerchantApply: false,
          onRefreshUser: () => {},
          onLogout: () => {},
          onNotify: (text, tone) => notices.push({ text, tone }),
        }),
      );
      await flushMicrotasks();
    });

    assert.match(dom.container.textContent, /暂不支持重新提交入驻申请/);
    assert.match(dom.container.textContent, /u_staff_1/);
    const refreshBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("刷新岗位状态"),
      "refresh access btn",
    );
    await clickEl(refreshBtn);
    assert.ok(notices.some((n) => n.text.includes("请将员工授权码交由管理员开通权限")));

    await act(async () => {
      root.render(
        createElement(BuyerApp, {
          products: [
            { id: "p1", status: "PUBLISHED" },
            { id: "p2", status: "DRAFT" },
          ],
          onWorkspaceChange: (w) => switched.push(w),
          onNotify: () => {},
        }),
      );
      await flushMicrotasks();
    });

    assert.match(dom.container.textContent, /当前展示 1 款在售货源/);
    await clickEl(
      findOne(dom.container, (el) => el.tagName === "BUTTON" && el.textContent === "切换商家工作台", "switch workspace"),
    );
    assert.deepEqual(switched, ["merchant"]);
  });

  test("#350 Mode-A standalone LiveLogin hides register tab and shows internal notice", async (t) => {
    const dom = installFakeDom(t);
    t.mock.method(api, "health", async () => ({
      status: "ok",
      liveMode: true,
      pcStorefrontEnabled: false,
    }));

    const root = await dom.mount(
      createElement(LiveLogin, {
        onLoggedIn: () => {},
      }),
    );

    const tabs = findElements(dom.container, (el) => el.getAttribute("role") === "tab");
    assert.equal(tabs.length, 1);
    assert.equal(tabs[0].textContent, "会员登录");
    assert.doesNotMatch(dom.container.textContent, /免费注册/);
    assert.match(dom.container.textContent, /当前仅开放内部工作台登录，内部员工账号请联系管理员开通/);

    // StorefrontAuthModal also locks to login when health returns pcStorefrontEnabled: false
    await act(async () => {
      root.render(
        createElement(StorefrontAuthModal, {
          open: true,
          initialMode: "register",
          onClose: () => {},
          onLoggedIn: () => {},
        }),
      );
      await flushMicrotasks();
    });
    assert.doesNotMatch(dom.container.textContent, /免费注册/);
    assert.doesNotMatch(dom.container.textContent, /确认登录密码/);
    assert.match(dom.container.textContent, /当前仅开放内部工作台登录，内部员工账号请联系管理员开通/);
  });

  test("#349 & #351 MerchantApplyFormCore shows image UNSUPPORTED_FILE_TYPE copy, clears stale error/file on >2MB pick, and enforces legalName maxLength", async (t) => {
    const dom = installFakeDom(t);
    t.mock.method(api, "loadCategories", async () => [
      { code: "GENERAL", name: "日用百货" },
      { code: "PACKAGING", name: "包装耗材" },
    ]);
    t.mock.method(api, "uploadEvidence", async () => {
      const err = new Error("不支持的文件格式，请上传符合要求的文件");
      err.code = "UNSUPPORTED_FILE_TYPE";
      err.status = 422;
      throw err;
    });

    await dom.mount(
      createElement(StorefrontOpenShopModal, {
        open: true,
        user: {
          id: "u_buyer_1",
          login: "buyer_1",
          platformRoles: [],
          permissions: [],
          merchants: [],
        },
        onClose: () => {},
        onApplied: () => {},
        onNotify: () => {},
      }),
    );

    const nameInput = findOne(
      dom.container,
      (el) => el.tagName === "INPUT" && (el.type === "text" || el.getAttribute("type") === "text"),
      "legalName input",
    );
    assert.equal(nameInput.getAttribute("maxlength"), "120");
    await changeValue(nameInput, "金华诚信五金厂");

    const fileInput = findOne(
      dom.container,
      (el) => el.tagName === "INPUT" && (el.type === "file" || el.getAttribute("type") === "file"),
      "license file input",
    );
    const fakeJpg = { name: "fake-license.jpg", type: "image/jpeg", size: 120 };
    await act(async () => {
      const props = getReactProps(fileInput);
      props.onChange({ target: { files: [fakeJpg], value: "C:\\fake-license.jpg" } });
      await flushMicrotasks();
    });
    assert.match(dom.container.textContent, /fake-license\.jpg/);

    const form = findOne(dom.container, (el) => el.tagName === "FORM", "apply form");
    await submitForm(form);
    assert.match(dom.container.textContent, /仅支持上传真实有效的 JPG 或 PNG 格式图片文件/);
    assert.doesNotMatch(dom.container.textContent, /发票请上传标准 PDF 文件/);

    // Switch to >2MB image -> clears outer error AND drops previously failed file
    const fileInputFilled = findOne(
      dom.container,
      (el) => el.tagName === "INPUT" && (el.type === "file" || el.getAttribute("type") === "file"),
      "license file input (filled)",
    );
    const bigPng = { name: "oversized.png", type: "image/png", size: 3 * 1024 * 1024 };
    await act(async () => {
      const props = getReactProps(fileInputFilled);
      props.onChange({ target: { files: [bigPng], value: "C:\\oversized.png" } });
      await flushMicrotasks();
    });
    assert.equal(findElements(dom.container, (el) => el.className.includes("sf-inline-alert")).length, 0);
    assert.doesNotMatch(dom.container.textContent, /fake-license\.jpg/);
    assert.match(dom.container.textContent, /图片大小超过 2MB，请压缩后重新选择/);

    // Editing legalName clears validation error (#351)
    await submitForm(form);
    assert.match(dom.container.textContent, /请上传清晰的营业执照照片/);
    await changeValue(nameInput, "金华诚信五金厂二店");
    assert.equal(findElements(dom.container, (el) => el.className.includes("sf-inline-alert")).length, 0);
  });

  test("#349 InvoiceActionDrawer retains specific PDF message on UNSUPPORTED_FILE_TYPE", async (t) => {
    const dom = installFakeDom(t);
    t.mock.method(api, "uploadEvidence", async () => {
      const err = new Error("不支持的文件格式，请上传符合要求的文件");
      err.code = "UNSUPPORTED_FILE_TYPE";
      err.status = 422;
      throw err;
    });

    await dom.mount(
      createElement(InvoiceActionDrawer, {
        modal: {
          mode: "issue",
          defaultNo: "INV-2026-001",
          item: {
            id: "inv_1",
            orderId: "ord_1",
            state: "REQUESTED",
            amountCents: 10000,
            buyerKind: "ENTERPRISE",
            invoiceType: "NORMAL",
            title: "测试企业",
            taxId: "91330100123456789A",
            email: "fin@example.com",
            createdAt: "2026-12-01T00:00:00Z",
          },
        },
        isSpecial: false,
        onClose: () => {},
        onMutated: async () => {},
        onNotify: () => {},
        onOpenEvidencePdf: async () => {},
      }),
    );

    const fileInput = findOne(
      dom.container,
      (el) => el.tagName === "INPUT" && (el.type === "file" || el.getAttribute("type") === "file"),
      "invoice pdf input",
    );
    await act(async () => {
      const props = getReactProps(fileInput);
      props.onChange({
        target: {
          files: [{ name: "bad.pdf", type: "application/pdf", size: 128 }],
          value: "C:\\bad.pdf",
        },
      });
      await flushMicrotasks();
    });
    const form = findOne(dom.container, (el) => el.tagName === "FORM", "invoice action form");
    await submitForm(form);
    assert.match(dom.container.textContent, /不支持的文件格式，发票请上传标准 PDF 文件/);
  });

  test("#351 live-mode reserved login prefixes (demo_, buyer_demo_, admin) are blocked client-side", async (t) => {
    const dom = installFakeDom(t);
    const registeredCalls = [];
    t.mock.method(api, "health", async () => ({
      status: "ok",
      liveMode: true,
      pcStorefrontEnabled: true,
    }));
    t.mock.method(api, "register", async (login, pwd) => {
      registeredCalls.push({ login, pwd });
      return { token: "tok" };
    });

    await dom.mount(
      createElement(StorefrontAuthModal, {
        open: true,
        initialMode: "register",
        onClose: () => {},
        onLoggedIn: () => {},
      }),
    );

    const [loginInput, pwdInput, confirmInput] = findElements(
      dom.container,
      (el) => el.tagName === "INPUT",
    );
    const form = findOne(dom.container, (el) => el.tagName === "FORM", "auth form");
    await changeValue(pwdInput, "StrongPass_2026!");
    await changeValue(confirmInput, "StrongPass_2026!");

    for (const reserved of ["deleted_acct", "demo_seller", "buyer_demo_01", "admin", "market_admin"]) {
      await changeValue(loginInput, reserved);
      await submitForm(form);
      assert.match(
        dom.container.textContent,
        /账号名不能使用系统保留前缀（wx_、deleted_、demo_ 等）或保留名称/,
        reserved,
      );
    }
    assert.equal(registeredCalls.length, 0);
  });
});
