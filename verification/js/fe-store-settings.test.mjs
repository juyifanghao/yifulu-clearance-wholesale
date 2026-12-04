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

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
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
    this.readOnly = false;
  }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get className() { return this._attrs.get("class") ?? ""; }
  set className(val) { this._attrs.set("class", val == null ? "" : String(val)); }
  setAttribute(name, value) {
    const key = String(name).toLowerCase();
    const str = String(value);
    this._attrs.set(key, str);
    if (key === "disabled") this.disabled = true;
    if (key === "readonly") this.readOnly = true;
    if (key === "value") this.value = str;
  }
  getAttribute(name) {
    const key = String(name).toLowerCase();
    return this._attrs.has(key) ? this._attrs.get(key) : null;
  }
  removeAttribute(name) {
    const key = String(name).toLowerCase();
    this._attrs.delete(key);
    if (key === "disabled") this.disabled = false;
    if (key === "readonly") this.readOnly = false;
  }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  blur() {}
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
  assert.ok(hits.length > 0, `Expected to find element: ${label}`);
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
      props.onClick({
        preventDefault() {},
        stopPropagation() {},
        target: el,
        currentTarget: el,
      });
    } else {
      el.dispatchEvent(new Event("click", { bubbles: true }));
    }
    await flushMicrotasks();
  });
}

async function changeValue(el, nextValue) {
  await act(async () => {
    el.value = nextValue;
    const props = getReactProps(el);
    if (props?.onChange) {
      props.onChange({
        target: el,
        currentTarget: el,
        preventDefault() {},
        stopPropagation() {},
      });
    }
    await flushMicrotasks();
  });
}

async function toggleCheck(el, nextChecked) {
  await act(async () => {
    el.checked = nextChecked;
    const props = getReactProps(el);
    if (props?.onChange) {
      props.onChange({
        target: el,
        currentTarget: el,
        preventDefault() {},
        stopPropagation() {},
      });
    }
    await flushMicrotasks();
  });
}

function installFakeDom(t) {
  const storageMap = new Map([["yifulu.market.console.token", "tok_merchant_settings"]]);
  const doc = new FakeNode(9, null);
  doc.ownerDocument = doc;
  const host = new EventTarget();
  host.document = doc;
  host.location = { hash: "#merchant", href: "http://localhost/#merchant", pathname: "/", search: "" };
  host.history = { pushState: () => {}, replaceState: () => {} };
  host.setTimeout = setTimeout;
  host.clearTimeout = clearTimeout;
  host.setInterval = setInterval;
  host.clearInterval = clearInterval;
  host.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  host.cancelAnimationFrame = (id) => clearTimeout(id);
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
  doc.createTextNode = (text) => {
    const node = new FakeNode(3, doc);
    node.nodeValue = text;
    return node;
  };
  doc.createComment = (text) => {
    const node = new FakeNode(8, doc);
    node.nodeValue = text;
    return node;
  };
  doc.createDocumentFragment = () => new FakeNode(11, doc);
  doc.documentElement = doc.createElement("html");
  doc.body = doc.createElement("body");
  doc.documentElement.appendChild(doc.body);
  const container = doc.createElement("div");
  doc.body.appendChild(container);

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
    for (const root of roots) {
      act(() => {
        root.unmount();
      });
    }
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

function makeAccess(perms, merchantId = "mer_1") {
  return {
    kind: "authenticated",
    scope: "merchant",
    userId: "u_mer_1",
    merchantId,
    merchantState: "ACTIVE",
    isMerchantOwner: false,
    merchantRoles: [],
    permissions: perms,
  };
}

function makePoint(overrides = {}) {
  return {
    id: "pp_1",
    version: 1,
    merchantId: "mer_1",
    name: "滨江直提仓",
    address: "杭州市滨江区江南大道 100 号",
    contactPhone: "0571-88880001",
    businessHours: "09:00-21:00",
    enabled: true,
    updatedAt: "2026-12-01T10:00:00Z",
    ...overrides,
  };
}

describe("StoreSettingsPage behavior characterization", () => {
  let viteServer;
  let moduleRunner;
  let StoreSettingsPage;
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
    const mod = await moduleRunner.import("/src/pages/merchant/StoreSettingsPage.tsx");
    StoreSettingsPage = mod.StoreSettingsPage;
  });

  after(async () => {
    if (moduleRunner) await moduleRunner.close();
    if (viteServer) await viteServer.close();
    if (prevLive === undefined) delete process.env.VITE_LIVE_MODE;
    else process.env.VITE_LIVE_MODE = prevLive;
  });

  test("loads live storefront + pickup points, updates live preview banner, and submits merchant.storefront", async (t) => {
    const dom = installFakeDom(t);
    const commands = [];
    const savedEvents = [];
    const notices = [];

    t.mock.method(globalThis, "fetch", async (url, init) => {
      const u = String(url);
      if (u === "/api/shops/mer_1") {
        return Response.json({
          data: {
            merchantId: "mer_1",
            sellerType: "FACTORY",
            shopName: "星河源头直营仓",
            logoRef: "",
            intro: "源头直发现货",
            servicePhone: "400-800-1122",
            pickupAddress: "浙江省义乌市国际商贸城 1 号仓",
            categories: ["PACKAGING"],
          },
        });
      }
      if (u.startsWith("/api/query?") && u.includes("pickupPoints")) {
        return Response.json({
          data: { items: [makePoint()], nextCursor: null },
        });
      }
      if (u === "/api/commands/merchant.storefront") {
        commands.push(JSON.parse(String(init?.body ?? "{}")));
        return Response.json({ ok: true, txOutcome: "COMMITTED", data: {} });
      }
      throw new Error(`Unexpected fetch: ${u}`);
    });

    await dom.mount(
      createElement(StoreSettingsPage, {
        merchantId: "mer_1",
        merchantName: "星河源头",
        merchantState: "ACTIVE",
        access: makeAccess(["merchant.shop.edit"]),
        onShopSaved: (next) => savedEvents.push(next),
        onNotify: (text, tone) => notices.push({ text, tone }),
      }),
    );

    const badge = findOne(
      dom.container,
      (el) => el.getAttribute("data-testid") === "merchant-seller-type-badge",
      "seller type badge",
    );
    assert.equal(badge.textContent, "工厂");
    assert.match(dom.container.textContent, /已开通 1 家自提门店/);
    assert.match(dom.container.textContent, /滨江直提仓/);

    const nameInput = findOne(
      dom.container,
      (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "店铺名称",
      "shopName input",
    );
    const phoneInput = findOne(
      dom.container,
      (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "客服电话",
      "servicePhone input",
    );
    await changeValue(nameInput, "星河旗舰批发仓");
    await changeValue(phoneInput, "0579-88889999");

    // Preview banner reflects edits immediately
    assert.match(dom.container.textContent, /星河旗舰批发仓/);
    assert.match(dom.container.textContent, /客服热线：0579-88889999/);

    const saveBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("保存店铺设置"),
      "save shop button",
    );
    await clickEl(saveBtn);

    assert.equal(commands.length, 1);
    assert.equal(commands[0].merchantId, "mer_1");
    assert.equal(commands[0].shopName, "星河旗舰批发仓");
    assert.equal(commands[0].servicePhone, "0579-88889999");
    assert.equal(savedEvents.length, 1);
    assert.deepEqual(savedEvents[0].categories, ["PACKAGING"]);
    assert.ok(notices.some((n) => n.text.includes("店铺展示设置已同步更新") && n.tone === "success"));
  });

  test("enforces RBAC boundaries and fail-closed save protection on storefront load error", async (t) => {
    const dom = installFakeDom(t);
    const requestedUrls = [];

    t.mock.method(globalThis, "fetch", async (url) => {
      const u = String(url);
      requestedUrls.push(u);
      if (u === "/api/shops/mer_1") {
        return new Response(JSON.stringify({ message: "server error" }), {
          status: 500,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Should not request unauthorized resource: ${u}`);
    });

    await dom.mount(
      createElement(StoreSettingsPage, {
        merchantId: "mer_1",
        merchantName: "无权店铺",
        merchantState: "ACTIVE",
        access: makeAccess([]),
        onNotify: () => {},
      }),
    );

    assert.equal(
      requestedUrls.some((u) => u.includes("pickupPoints")),
      false,
      "must not fetch pickupPoints without read permission",
    );
    assert.match(dom.container.textContent, /无网点读取权限/);
    assert.match(dom.container.textContent, /店铺资料加载失败/);

    const nameInput = findOne(
      dom.container,
      (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "店铺名称",
      "shopName input",
    );
    assert.equal(nameInput.readOnly, true);

    const saveBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("保存店铺设置"),
      "save shop button",
    );
    assert.equal(saveBtn.disabled, true);

    const createPointBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("新增自提门店"),
      "create pickup point button",
    );
    assert.equal(createPointBtn.disabled, true);
  });

  test("supports pickup point create drawer validation, edit drawer update, and status toggle", async (t) => {
    const dom = installFakeDom(t);
    const commands = [];
    const notices = [];

    t.mock.method(globalThis, "fetch", async (url, init) => {
      const u = String(url);
      if (u === "/api/shops/mer_1") {
        return Response.json({
          data: {
            merchantId: "mer_1",
            sellerType: "SELF_OPERATED",
            shopName: "自营店",
            logoRef: "",
            intro: "",
            servicePhone: "",
            pickupAddress: "",
            categories: [],
          },
        });
      }
      if (u.startsWith("/api/query?") && u.includes("pickupPoints")) {
        return Response.json({
          data: { items: [makePoint()], nextCursor: null },
        });
      }
      if (u === "/api/commands/merchant.pickupPointCreate") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        commands.push({ cmd: "merchant.pickupPointCreate", body });
        return Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: makePoint({
            id: "pp_2",
            name: body.name,
            address: body.address,
            contactPhone: body.contactPhone,
            businessHours: body.businessHours,
          }),
        });
      }
      if (u === "/api/commands/merchant.pickupPointUpdate") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        commands.push({ cmd: "merchant.pickupPointUpdate", body });
        return Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: makePoint({
            id: body.pickupPointId,
            name: body.name,
            address: body.address,
            contactPhone: body.contactPhone,
            businessHours: body.businessHours,
            enabled: body.enabled,
            version: 2,
          }),
        });
      }
      throw new Error(`Unexpected fetch: ${u}`);
    });

    await dom.mount(
      createElement(StoreSettingsPage, {
        merchantId: "mer_1",
        merchantName: "自营店",
        merchantState: "ACTIVE",
        access: makeAccess(["merchant.shop.edit", "merchant.pickup.verify"]),
        onNotify: (text, tone) => notices.push({ text, tone }),
      }),
    );

    // 1. Open create drawer and verify validation
    const createBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("新增自提门店"),
      "create pickup point button",
    );
    await clickEl(createBtn);

    const submitCreateBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("确认创建门店"),
      "confirm create pickup button",
    );
    await clickEl(submitCreateBtn);
    assert.match(dom.container.textContent, /请填写门店或自提网点名称/);

    await changeValue(
      findOne(dom.container, (el) => el.getAttribute("aria-label") === "自提网点名称", "point name"),
      "萧山二号直提仓",
    );
    await changeValue(
      findOne(dom.container, (el) => el.getAttribute("aria-label") === "自提网点地址", "point addr"),
      "杭州市萧山区空港大道 8 号",
    );
    await changeValue(
      findOne(dom.container, (el) => el.getAttribute("aria-label") === "自提网点电话", "point phone"),
      "0571-88880002",
    );
    const pillBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent === "08:30-18:00",
      "hours pill",
    );
    await clickEl(pillBtn);
    await clickEl(submitCreateBtn);

    assert.equal(commands[0].cmd, "merchant.pickupPointCreate");
    assert.equal(commands[0].body.businessHours, "08:30-18:00");
    assert.match(dom.container.textContent, /萧山二号直提仓/);

    // 2. Toggle disable on first card
    const disableBtns = findElements(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent === "停用",
    );
    assert.ok(disableBtns.length >= 1);
    await clickEl(disableBtns[0]);
    assert.equal(commands[1].cmd, "merchant.pickupPointUpdate");
    assert.equal(commands[1].body.enabled, false);
    assert.match(dom.container.textContent, /已暂停/);

    // 3. Open edit drawer and re-enable via checkbox
    const editBtns = findElements(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent === "编辑",
    );
    await clickEl(editBtns[0]);
    const checkbox = findOne(
      dom.container,
      (el) =>
        el.tagName === "INPUT" &&
        (el.type === "checkbox" || el.getAttribute("type") === "checkbox"),
      "edit enabled checkbox",
    );
    await toggleCheck(checkbox, true);
    const saveEditBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("保存门店修改"),
      "save edit pickup button",
    );
    await clickEl(saveEditBtn);
    assert.equal(commands[2].cmd, "merchant.pickupPointUpdate");
    assert.equal(commands[2].body.enabled, true);
    assert.ok(notices.some((n) => n.text.includes("已更新")));
  });

  test("switching merchantId clears stale shop/points and ignores late responses from previous merchant", async (t) => {
    const dom = installFakeDom(t);
    const mer1ShopDeferred = createDeferred();

    t.mock.method(globalThis, "fetch", async (url) => {
      const u = String(url);
      if (u === "/api/shops/mer_1") return mer1ShopDeferred.promise;
      if (u === "/api/shops/mer_2") {
        return Response.json({
          data: {
            merchantId: "mer_2",
            sellerType: "THIRD_PARTY",
            shopName: "二号合作品牌仓",
            logoRef: "",
            intro: "二号仓简介",
            servicePhone: "400-222-3333",
            pickupAddress: "广州白云二号仓",
            categories: ["HARDWARE"],
          },
        });
      }
      if (u.startsWith("/api/query?") && u.includes("pickupPoints")) {
        return Response.json({
          data: { items: [], nextCursor: null },
        });
      }
      throw new Error(`Unexpected fetch: ${u}`);
    });

    const root = await dom.mount(
      createElement(StoreSettingsPage, {
        merchantId: "mer_1",
        merchantName: "一号旧店",
        merchantState: "ACTIVE",
        access: makeAccess(["merchant.shop.edit"]),
        onNotify: () => {},
      }),
    );

    // Switch to mer_2 before mer_1 responds
    await act(async () => {
      root.render(
        createElement(StoreSettingsPage, {
          merchantId: "mer_2",
          merchantName: "二号新店",
          merchantState: "ACTIVE",
          access: makeAccess(["merchant.shop.edit"]),
          onNotify: () => {},
        }),
      );
      await flushMicrotasks();
    });

    // Now resolve late mer_1 response — must be ignored!
    await act(async () => {
      mer1ShopDeferred.resolve(
        Response.json({
          data: {
            merchantId: "mer_1",
            sellerType: "SELF_OPERATED",
            shopName: "被污染的一号旧店",
            logoRef: "",
            intro: "旧简介",
            servicePhone: "400-111-0000",
            pickupAddress: "旧地址",
            categories: ["GENERAL"],
          },
        }),
      );
      await flushMicrotasks();
    });

    assert.match(dom.container.textContent, /二号合作品牌仓/);
    assert.doesNotMatch(dom.container.textContent, /被污染的一号旧店/);
  });

  test("in-flight logo upload from merchant A never contaminates merchant B after switch", async (t) => {
    const dom = installFakeDom(t);
    const uploadDeferred = createDeferred();
    const notices = [];
    const saved = [];

    t.mock.method(globalThis, "fetch", async (url) => {
      const u = String(url);
      if (u === "/api/shops/mer_1") {
        return Response.json({
          data: {
            merchantId: "mer_1",
            sellerType: "FACTORY",
            shopName: "一号旧店",
            logoRef: "",
            intro: "",
            servicePhone: "",
            pickupAddress: "",
            categories: [],
          },
        });
      }
      if (u === "/api/shops/mer_2") {
        return Response.json({
          data: {
            merchantId: "mer_2",
            sellerType: "THIRD_PARTY",
            shopName: "二号新店",
            logoRef: "",
            intro: "",
            servicePhone: "",
            pickupAddress: "",
            categories: [],
          },
        });
      }
      if (u.startsWith("/api/query?") && u.includes("pickupPoints")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      if (u === "/api/commands/evidence.upload") {
        return uploadDeferred.promise;
      }
      throw new Error(`Unexpected fetch: ${u}`);
    });

    const origCreateObjectURL = URL.createObjectURL;
    URL.createObjectURL = () => "blob:mock-logo-mer-1";
    t.after(() => {
      URL.createObjectURL = origCreateObjectURL;
    });

    const root = await dom.mount(
      createElement(StoreSettingsPage, {
        merchantId: "mer_1",
        merchantName: "一号旧店",
        merchantState: "ACTIVE",
        access: makeAccess(["merchant.shop.edit"], "mer_1"),
        onShopSaved: (next) => saved.push(next),
        onNotify: (text, tone) => notices.push({ text, tone }),
      }),
    );

    const fileInput = findOne(
      dom.container,
      (el) => el.tagName === "INPUT" && el.getAttribute("aria-label") === "上传店铺标识",
      "logo file input",
    );
    const fakeFile = new File([new Uint8Array(64)], "logo.png", { type: "image/png" });
    await act(async () => {
      const props = getReactProps(fileInput);
      props.onChange({ target: { files: [fakeFile], value: "C:\\logo.png" } });
      await flushMicrotasks();
    });

    // Switch to mer_2 while mer_1 logo upload is still in-flight
    await act(async () => {
      root.render(
        createElement(StoreSettingsPage, {
          merchantId: "mer_2",
          merchantName: "二号新店",
          merchantState: "ACTIVE",
          access: makeAccess(["merchant.shop.edit"], "mer_2"),
          onShopSaved: (next) => saved.push(next),
          onNotify: (text, tone) => notices.push({ text, tone }),
        }),
      );
      await flushMicrotasks();
    });

    // Resolve stale mer_1 upload
    await act(async () => {
      uploadDeferred.resolve(
        Response.json({ ok: true, txOutcome: "COMMITTED", data: { id: "ev_logo_mer_1" } }),
      );
      await flushMicrotasks();
    });

    assert.equal(
      findElements(dom.container, (el) => el.tagName === "IMG" && el.getAttribute("src") === "blob:mock-logo-mer-1").length,
      0,
      "merchant A logo preview must not leak into merchant B banner",
    );
    assert.equal(notices.length, 0, "stale logo upload must not notify on merchant B");
  });

  test("handleSaveShop blocks same-frame double submit and suppresses stale callback after merchant switch", async (t) => {
    const dom = installFakeDom(t);
    const saveDeferred = createDeferred();
    let saveCalls = 0;
    const savedEvents = [];
    const notices = [];

    t.mock.method(globalThis, "fetch", async (url) => {
      const u = String(url);
      if (u === "/api/shops/mer_1" || u === "/api/shops/mer_2") {
        const id = u.endsWith("mer_1") ? "mer_1" : "mer_2";
        return Response.json({
          data: {
            merchantId: id,
            sellerType: "SELF_OPERATED",
            shopName: id === "mer_1" ? "一号店" : "二号店",
            logoRef: "",
            intro: "",
            servicePhone: "",
            pickupAddress: "",
            categories: [],
          },
        });
      }
      if (u.startsWith("/api/query?") && u.includes("pickupPoints")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      if (u === "/api/commands/merchant.storefront") {
        saveCalls += 1;
        return saveDeferred.promise;
      }
      throw new Error(`Unexpected fetch: ${u}`);
    });

    const root = await dom.mount(
      createElement(StoreSettingsPage, {
        merchantId: "mer_1",
        merchantName: "一号店",
        merchantState: "ACTIVE",
        access: makeAccess(["merchant.shop.edit"], "mer_1"),
        onShopSaved: (next) => savedEvents.push(next),
        onNotify: (text, tone) => notices.push({ text, tone }),
      }),
    );

    const saveBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("保存店铺设置"),
      "save shop button",
    );
    // Same-frame double click before React re-renders disabled state
    await act(async () => {
      const props = getReactProps(saveBtn);
      props.onClick();
      props.onClick();
      await flushMicrotasks();
    });
    assert.equal(saveCalls, 1, "same-frame double click must submit merchant.storefront only once");

    // Switch merchant while save is still in-flight
    await act(async () => {
      root.render(
        createElement(StoreSettingsPage, {
          merchantId: "mer_2",
          merchantName: "二号店",
          merchantState: "ACTIVE",
          access: makeAccess(["merchant.shop.edit"], "mer_2"),
          onShopSaved: (next) => savedEvents.push(next),
          onNotify: (text, tone) => notices.push({ text, tone }),
        }),
      );
      await flushMicrotasks();
    });

    await act(async () => {
      saveDeferred.resolve(Response.json({ ok: true, txOutcome: "COMMITTED", data: {} }));
      await flushMicrotasks();
    });

    assert.equal(savedEvents.length, 0, "stale save must not invoke onShopSaved after merchant switch");
    assert.equal(notices.length, 0, "stale save must not notify after merchant switch");
  });

  test("handleTogglePoint blocks same-frame double click and suppresses stale mutation after merchant switch", async (t) => {
    const dom = installFakeDom(t);
    const toggleDeferred = createDeferred();
    let toggleCalls = 0;
    const notices = [];

    t.mock.method(globalThis, "fetch", async (url) => {
      const u = String(url);
      if (u === "/api/shops/mer_1" || u === "/api/shops/mer_2") {
        const id = u.endsWith("mer_1") ? "mer_1" : "mer_2";
        return Response.json({
          data: {
            merchantId: id,
            sellerType: "SELF_OPERATED",
            shopName: id === "mer_1" ? "一号店" : "二号店",
            logoRef: "",
            intro: "",
            servicePhone: "",
            pickupAddress: "",
            categories: [],
          },
        });
      }
      if (u.startsWith("/api/query?") && u.includes("pickupPoints")) {
        const isMer1 = u.includes("mer_1");
        return Response.json({
          data: {
            items: isMer1 ? [makePoint({ id: "pp_shared", name: "一号网点" })] : [makePoint({ id: "pp_shared", merchantId: "mer_2", name: "二号网点", enabled: true })],
            nextCursor: null,
          },
        });
      }
      if (u === "/api/commands/merchant.pickupPointUpdate") {
        toggleCalls += 1;
        return toggleDeferred.promise;
      }
      throw new Error(`Unexpected fetch: ${u}`);
    });

    const root = await dom.mount(
      createElement(StoreSettingsPage, {
        merchantId: "mer_1",
        merchantName: "一号店",
        merchantState: "ACTIVE",
        access: makeAccess(["merchant.shop.edit", "merchant.pickup.verify"], "mer_1"),
        onNotify: (text, tone) => notices.push({ text, tone }),
      }),
    );

    const disableBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent === "停用",
      "disable pickup button",
    );
    await act(async () => {
      const props = getReactProps(disableBtn);
      props.onClick();
      props.onClick();
      await flushMicrotasks();
    });
    assert.equal(toggleCalls, 1, "same-frame double click must invoke pickupPointUpdate only once");

    // Switch to mer_2 while toggle is in-flight
    await act(async () => {
      root.render(
        createElement(StoreSettingsPage, {
          merchantId: "mer_2",
          merchantName: "二号店",
          merchantState: "ACTIVE",
          access: makeAccess(["merchant.shop.edit", "merchant.pickup.verify"], "mer_2"),
          onNotify: (text, tone) => notices.push({ text, tone }),
        }),
      );
      await flushMicrotasks();
    });

    await act(async () => {
      toggleDeferred.resolve(
        Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: makePoint({ id: "pp_shared", merchantId: "mer_1", name: "一号网点", enabled: false, version: 2 }),
        }),
      );
      await flushMicrotasks();
    });

    assert.match(dom.container.textContent, /二号网点/);
    assert.doesNotMatch(dom.container.textContent, /一号网点/);
    assert.equal(notices.length, 0, "stale toggle must not notify on merchant B");
  });

  test("PickupPointDrawer blocks same-frame double submit and suppresses stale onSaved after merchant switch unmount", async (t) => {
    const dom = installFakeDom(t);
    const createDeferredReq = createDeferred();
    let createCalls = 0;
    const notices = [];

    t.mock.method(globalThis, "fetch", async (url) => {
      const u = String(url);
      if (u === "/api/shops/mer_1" || u === "/api/shops/mer_2") {
        const id = u.endsWith("mer_1") ? "mer_1" : "mer_2";
        return Response.json({
          data: {
            merchantId: id,
            sellerType: "SELF_OPERATED",
            shopName: id === "mer_1" ? "一号店" : "二号店",
            logoRef: "",
            intro: "",
            servicePhone: "",
            pickupAddress: "",
            categories: [],
          },
        });
      }
      if (u.startsWith("/api/query?") && u.includes("pickupPoints")) {
        return Response.json({ data: { items: [], nextCursor: null } });
      }
      if (u === "/api/commands/merchant.pickupPointCreate") {
        createCalls += 1;
        return createDeferredReq.promise;
      }
      throw new Error(`Unexpected fetch: ${u}`);
    });

    const root = await dom.mount(
      createElement(StoreSettingsPage, {
        merchantId: "mer_1",
        merchantName: "一号店",
        merchantState: "ACTIVE",
        access: makeAccess(["merchant.shop.edit", "merchant.pickup.verify"], "mer_1"),
        onNotify: (text, tone) => notices.push({ text, tone }),
      }),
    );

    await clickEl(
      findOne(dom.container, (el) => el.tagName === "BUTTON" && el.textContent.includes("新增自提门店"), "open create drawer"),
    );
    await changeValue(
      findOne(dom.container, (el) => el.getAttribute("aria-label") === "自提网点名称", "point name"),
      "一号新网点",
    );
    await changeValue(
      findOne(dom.container, (el) => el.getAttribute("aria-label") === "自提网点地址", "point addr"),
      "杭州市滨江区 99 号",
    );
    await changeValue(
      findOne(dom.container, (el) => el.getAttribute("aria-label") === "自提网点电话", "point phone"),
      "0571-88889999",
    );

    const submitBtn = findOne(
      dom.container,
      (el) => el.tagName === "BUTTON" && el.textContent.includes("确认创建门店"),
      "submit create point",
    );
    await act(async () => {
      const props = getReactProps(submitBtn);
      props.onClick();
      props.onClick();
      await flushMicrotasks();
    });
    assert.equal(createCalls, 1, "same-frame double submit in PickupPointDrawer must fire once");

    // Switch merchant while create is still in-flight (closes/unmounts drawer)
    await act(async () => {
      root.render(
        createElement(StoreSettingsPage, {
          merchantId: "mer_2",
          merchantName: "二号店",
          merchantState: "ACTIVE",
          access: makeAccess(["merchant.shop.edit", "merchant.pickup.verify"], "mer_2"),
          onNotify: (text, tone) => notices.push({ text, tone }),
        }),
      );
      await flushMicrotasks();
    });

    await act(async () => {
      createDeferredReq.resolve(
        Response.json({
          ok: true,
          txOutcome: "COMMITTED",
          data: makePoint({ id: "pp_mer1_leaked", merchantId: "mer_1", name: "一号新网点" }),
        }),
      );
      await flushMicrotasks();
    });

    assert.doesNotMatch(dom.container.textContent, /一号新网点/, "stale drawer save must not inject merchant A point into merchant B");
    assert.equal(notices.length, 0, "stale drawer save must not notify on merchant B");
  });
});
