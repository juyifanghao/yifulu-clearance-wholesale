import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test, { after, before, describe } from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { createServer, createServerModuleRunner } = await import(
  pathToFileURL(admin.resolve("vite"))
);
const { act, createElement } = admin("react");
const { createRoot } = admin("react-dom/client");

const srcRoot = new URL("../../clients/admin-web/src/", import.meta.url);
const srcPath = (rel) => fileURLToPath(new URL(rel, srcRoot));

class FakeNode extends EventTarget {
  constructor(nodeType, ownerDocument) {
    super();
    this.nodeType = nodeType;
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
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
  appendChild(child) { return this.insertBefore(child, null); }
  insertBefore(child, refNode) {
    if (child.nodeType === 11) {
      for (const k of [...child.childNodes]) this.insertBefore(k, refNode);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    const idx = refNode ? this.childNodes.indexOf(refNode) : -1;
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
  contains(target) {
    let cur = target;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
}

class FakeText extends FakeNode {
  constructor(text, ownerDocument) { super(3, ownerDocument); this._data = String(text ?? ""); }
  get nodeValue() { return this._data; }
  set nodeValue(v) { this._data = String(v ?? ""); }
  get data() { return this._data; }
  set data(v) { this._data = String(v ?? ""); }
  get textContent() { return this._data; }
  set textContent(v) { this._data = String(v ?? ""); }
}

class FakeComment extends FakeNode {
  constructor(text, ownerDocument) { super(8, ownerDocument); this.nodeValue = String(text ?? ""); this.data = this.nodeValue; }
  get textContent() { return ""; }
}

class FakeFragment extends FakeNode {
  constructor(ownerDocument) { super(11, ownerDocument); }
}

class FakeElement extends FakeNode {
  constructor(tagName, ownerDocument, namespaceURI = "http://www.w3.org/1999/xhtml") {
    super(1, ownerDocument);
    this.tagName = String(tagName).toUpperCase();
    this.nodeName = this.tagName;
    this.namespaceURI = namespaceURI;
    this.attributes = new Map();
    this.style = {};
    this.dataset = {};
    this.disabled = false;
    this.checked = false;
    this.value = "";
    this.selected = false;
    this.defaultSelected = false;
    this.multiple = false;
    this.tabIndex = 0;
  }
  get options() { return this.querySelectorAll("option"); }
  get className() { return this.attributes.get("class") ?? ""; }
  set className(v) { this.attributes.set("class", String(v ?? "")); }
  get textContent() { return this.childNodes.map((n) => n.textContent ?? "").join(""); }
  set textContent(v) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    if (v !== null && v !== undefined && String(v) !== "") {
      this.appendChild(new FakeText(String(v), this.ownerDocument));
    }
  }
  setAttribute(name, value) {
    const k = String(name).toLowerCase();
    const s = String(value ?? "");
    this.attributes.set(k, s);
    if (k === "disabled") this.disabled = true;
    if (k === "value") this.value = s;
  }
  removeAttribute(name) {
    const k = String(name).toLowerCase();
    this.attributes.delete(k);
    if (k === "disabled") this.disabled = false;
  }
  getAttribute(name) {
    const k = String(name).toLowerCase();
    return this.attributes.has(k) ? this.attributes.get(k) : null;
  }
  hasAttribute(name) { return this.attributes.has(String(name).toLowerCase()); }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  blur() {
    if (this.ownerDocument && this.ownerDocument.activeElement === this) {
      this.ownerDocument.activeElement = this.ownerDocument.body;
    }
  }
  getBoundingClientRect() { return { top: 0, left: 0, right: 100, bottom: 30, width: 100, height: 30 }; }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  querySelectorAll(selector) {
    const wanted = selector.trim().toUpperCase();
    const out = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 1) {
          if (wanted === "*" || child.tagName === wanted) out.push(child);
          walk(child);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

function getReactProps(el) {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
  return key ? el[key] : null;
}

function clickButton(el) {
  const props = getReactProps(el);
  assert.ok(props?.onClick, `button missing onClick: ${el.textContent}`);
  props.onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: el, target: el });
}

function submitForm(formEl) {
  const props = getReactProps(formEl);
  assert.ok(props?.onSubmit, "form missing onSubmit");
  props.onSubmit({ preventDefault() {}, stopPropagation() {}, currentTarget: formEl, target: formEl });
}

function changeInput(el, value, extra = {}) {
  const props = getReactProps(el);
  assert.ok(props?.onChange, `input missing onChange: ${el.tagName}`);
  el.value = value;
  props.onChange({
    target: { value, ...extra },
    currentTarget: { value, ...extra },
    preventDefault() {},
    stopPropagation() {},
  });
}

async function flushUi(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const globalKeys = [
  "window", "document", "navigator", "HTMLElement", "Node",
  "Element", "sessionStorage", "localStorage", "IS_REACT_ACT_ENVIRONMENT",
];

describe("FT-04 PermissionsPage modal decomposition characterization tests", () => {
  let sharedServer;
  let sharedRunner;
  let sharedDoc;
  let savedGlobals;
  let originalEnvLive;
  let apiMod;
  let PermissionsPage;

  before(async () => {
    originalEnvLive = process.env.VITE_LIVE_MODE;
    process.env.VITE_LIVE_MODE = "true";
    savedGlobals = globalKeys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
    const storage = new Map();

    const doc = Object.assign(new FakeNode(9, null), {
      defaultView: null,
      activeElement: null,
      createElement(tag) { return new FakeElement(tag, doc); },
      createElementNS(ns, tag) { return new FakeElement(tag, doc, ns); },
      createTextNode(text) { return new FakeText(text, doc); },
      createComment(text) { return new FakeComment(text, doc); },
      createDocumentFragment() { return new FakeFragment(doc); },
      querySelectorAll(selector) { return doc.body.querySelectorAll(selector); },
      querySelector(selector) { return doc.body.querySelector(selector); },
    });
    doc.ownerDocument = doc;
    doc.documentElement = new FakeElement("html", doc);
    doc.body = new FakeElement("body", doc);
    doc.documentElement.appendChild(doc.body);
    doc.activeElement = doc.body;
    sharedDoc = doc;

    const win = Object.assign(new EventTarget(), {
      document: doc,
      location: { hash: "", pathname: "/", search: "", href: "http://localhost/" },
      history: { pushState() {}, replaceState() {} },
      navigator: { userAgent: "node-test" },
      HTMLIFrameElement: class {},
      HTMLElement: FakeElement,
      Node: FakeNode,
      Element: FakeElement,
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      requestAnimationFrame: (cb) => globalThis.setTimeout(() => cb(Date.now()), 0),
      cancelAnimationFrame: (id) => globalThis.clearTimeout(id),
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    });
    doc.defaultView = win;

    const storageImpl = {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
      clear: () => storage.clear(),
    };
    Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: win });
    Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: doc });
    Object.defineProperty(globalThis, "navigator", { configurable: true, writable: true, value: win.navigator });
    Object.defineProperty(globalThis, "HTMLElement", { configurable: true, writable: true, value: FakeElement });
    Object.defineProperty(globalThis, "Node", { configurable: true, writable: true, value: FakeNode });
    Object.defineProperty(globalThis, "Element", { configurable: true, writable: true, value: FakeElement });
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, writable: true, value: storageImpl });
    Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: storageImpl });
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;

    sharedServer = await createServer({
      configFile: false,
      logLevel: "silent",
      server: { middlewareMode: true, ws: false },
      appType: "custom",
      optimizeDeps: { noDiscovery: true },
    });
    sharedRunner = createServerModuleRunner(sharedServer.environments.ssr);
    apiMod = await sharedRunner.import(srcPath("services/api.ts"));
    ({ PermissionsPage } = await sharedRunner.import(srcPath("pages/management/PermissionsPage.tsx")));
  });

  after(async () => {
    if (sharedRunner) await sharedRunner.close();
    if (sharedServer) await sharedServer.close();
    if (originalEnvLive === undefined) delete process.env.VITE_LIVE_MODE;
    else process.env.VITE_LIVE_MODE = originalEnvLive;
    for (const [k, desc] of savedGlobals ?? []) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });

  function mountPage(t, props) {
    const container = sharedDoc.createElement("div");
    sharedDoc.body.appendChild(container);
    const root = createRoot(container);
    let mounted = true;
    const unmount = () => {
      if (!mounted) return;
      mounted = false;
      act(() => root.unmount());
      if (container.parentNode) container.parentNode.removeChild(container);
    };
    t.after(unmount);
    act(() => root.render(createElement(PermissionsPage, props)));
    return { container, unmount };
  }

  test("PermissionsPage platform mode executes role.create, role.update, platform.roles, role.binding, and platform.userStatus (incl. self-disable block)", async (t) => {
    const commands = [];
    const notifications = [];
    const rolesFixture = [
      {
        id: "role_ops_1", code: "OPS_AUDITOR", name: "巡检专员",
        scopeType: "PLATFORM", scopeId: "", permissions: ["platform.catalog.manage"], enabled: true,
      },
    ];
    const bindingsFixture = [
      {
        id: "rb_1", version: 0, ownerId: "usr_staff_01", scopeType: "PLATFORM", scopeId: "",
        roleId: "role_ops_1", enabled: true, _ownerLogin: "staff_alice", _ownerStatus: "ACTIVE",
      },
    ];

    t.mock.method(apiMod.api, "query", async (view) => {
      if (view === "roles") return { items: rolesFixture, nextCursor: null };
      if (view === "roleBindings") return { items: bindingsFixture, nextCursor: null };
      return { items: [], nextCursor: null };
    });
    t.mock.method(apiMod.api, "runCommand", async (cmd, payload) => {
      commands.push({ cmd, payload });
      return {};
    });

    const props = {
      isPlatform: true,
      liveUser: { id: "usr_admin_self", login: "admin_main", platformRoles: ["ADMIN"], permissions: ["platform.role.manage"], merchants: [] },
      merchants: [{ id: "m_1", name: "自营旗舰店", ownerId: "usr_seller_1" }],
      access: {
        kind: "authenticated", scope: "platform", userId: "usr_admin_self",
        platformRoles: ["ADMIN"], permissions: ["platform.role.manage"], memberMerchantIds: [],
      },
      onNotify: (msg, tone) => notifications.push({ msg, tone }),
    };

    mountPage(t, props);
    await flushUi();

    // 1. Create role drawer -> role.create with normalized uppercase code
    const createRoleBtn = sharedDoc.body.querySelectorAll("button").find((b) => b.textContent.includes("新建角色"));
    assert.ok(createRoleBtn);
    act(() => clickButton(createRoleBtn));
    const roleForm = sharedDoc.body.querySelectorAll("form").find((f) => f.getAttribute("id") === "role-matrix-form");
    assert.ok(roleForm);
    const roleInputs = roleForm.querySelectorAll("input").filter((i) => (i.type || i.getAttribute("type")) !== "checkbox");
    act(() => {
      changeInput(roleInputs[0], "风控专员");
      changeInput(roleInputs[1], "risk_guard");
    });
    act(() => submitForm(roleForm));
    await flushUi();
    assert.deepEqual(commands[0], {
      cmd: "role.create",
      payload: {
        scopeType: "PLATFORM",
        scopeId: "",
        code: "RISK_GUARD",
        name: "风控专员",
        permissions: ["platform.catalog.manage"],
      },
    });

    // 2. Edit role drawer -> role.update
    const editRoleBtn = sharedDoc.body.querySelectorAll("button").find((b) => b.textContent.includes("编辑权限"));
    assert.ok(editRoleBtn);
    act(() => clickButton(editRoleBtn));
    const editForm = sharedDoc.body.querySelectorAll("form").find((f) => f.getAttribute("id") === "role-matrix-form");
    assert.ok(editForm);
    const editInputs = editForm.querySelectorAll("input").filter((i) => (i.type || i.getAttribute("type")) !== "checkbox");
    act(() => changeInput(editInputs[0], "巡检主管"));
    act(() => submitForm(editForm));
    await flushUi();
    assert.deepEqual(commands[1], {
      cmd: "role.update",
      payload: {
        roleId: "role_ops_1",
        name: "巡检主管",
        permissions: ["platform.catalog.manage"],
        enabled: true,
      },
    });

    // 3. Grant platform roles modal -> platform.roles
    const grantBtn = sharedDoc.body.querySelectorAll("button").find((b) => b.textContent.includes("授予平台岗位"));
    assert.ok(grantBtn);
    act(() => clickButton(grantBtn));
    const grantForm = sharedDoc.body.querySelectorAll("form")[0];
    assert.ok(grantForm);
    const grantInput = grantForm.querySelectorAll("input").find((i) => (i.type || i.getAttribute("type")) !== "checkbox");
    act(() => changeInput(grantInput, "usr_staff_01"));
    act(() => submitForm(grantForm));
    await flushUi();
    assert.deepEqual(commands[2], {
      cmd: "platform.roles",
      payload: { userId: "usr_staff_01", roles: ["REVIEWER"] },
    });

    // 4. Bind role modal -> role.binding
    const bindBtn = sharedDoc.body.querySelectorAll("button").find((b) => b.textContent.includes("分配角色成员"));
    assert.ok(bindBtn);
    act(() => clickButton(bindBtn));
    const bindForm = sharedDoc.body.querySelectorAll("form")[0];
    assert.ok(bindForm);
    const bindUserInput = bindForm.querySelectorAll("input")[0];
    act(() => changeInput(bindUserInput, "usr_staff_01"));
    act(() => submitForm(bindForm));
    await flushUi();
    assert.deepEqual(commands[3], {
      cmd: "role.binding",
      payload: {
        userId: "usr_staff_01",
        roleId: "role_ops_1",
        scopeType: "PLATFORM",
        scopeId: "",
        enabled: true,
      },
    });

    // 5. User status modal -> blocks self-disable, then executes platform.userStatus on target
    const statusBtn = sharedDoc.body.querySelectorAll("button").find((b) => b.textContent.includes("账号启用/停用"));
    assert.ok(statusBtn);
    act(() => clickButton(statusBtn));
    const statusForm = sharedDoc.body.querySelectorAll("form")[0];
    assert.ok(statusForm);
    const statusInput = statusForm.querySelectorAll("input")[0];
    act(() => changeInput(statusInput, "usr_admin_self"));
    act(() => submitForm(statusForm));
    await flushUi();
    assert.equal(commands.length, 4, "must reject self-disable without calling platform.userStatus");
    assert.ok(sharedDoc.body.textContent.includes("不能停用或变更当前正在登录的管理员账号"));

    act(() => changeInput(statusInput, "usr_staff_01"));
    act(() => submitForm(statusForm));
    await flushUi();
    assert.equal(commands.length, 5);
    assert.equal(commands[4].cmd, "platform.userStatus");
    assert.equal(commands[4].payload.userId, "usr_staff_01");
    assert.equal(commands[4].payload.enabled, false);
    assert.ok(commands[4].payload.reason.length > 0);
  });
});
