import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const admin = createRequire(
  new URL("../../clients/admin-web/package.json", import.meta.url),
);
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const React = admin("react");
const { act } = React;
const { createRoot } = admin("react-dom/client");
const { renderToStaticMarkup } = admin("react-dom/server");

const srcRoot = fileURLToPath(
  new URL("../../clients/admin-web/src/", import.meta.url),
).replaceAll("\\", "/");

async function loadSuppliersModules() {
  const entry = "virtual:suppliers-page-test";
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  try {
    return (
      await runnerImport(entry, {
        configFile: false,
        plugins: [
          {
            name: "suppliers-page-test-entry",
            resolveId(id) {
              if (id === entry) return "\0" + entry;
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export { api } from "/@fs/${srcRoot}services/api.ts";`,
                  `export { SuppliersPage } from "/@fs/${srcRoot}pages/merchant/SuppliersPage.tsx";`,
                  `export { SupplierDirectoryTab } from "/@fs/${srcRoot}pages/merchant/suppliers/SupplierDirectoryTab.tsx";`,
                  `export { SupplierReconciliationTab } from "/@fs/${srcRoot}pages/merchant/suppliers/SupplierFulfillmentTabs.tsx";`,
                  `export * as supplierHelpers from "/@fs/${srcRoot}pages/merchant/suppliers/supplierHelpers.ts";`,
                  `export * as supplierPortalModel from "/@fs/${srcRoot}pages/supplier/supplierPortalModel.ts";`,
                ].join("\n");
              }
            },
          },
        ],
      })
    ).module;
  } finally {
    if (storage) Object.defineProperty(globalThis, "sessionStorage", storage);
    else delete globalThis.sessionStorage;
  }
}

const {
  api,
  SuppliersPage,
  SupplierDirectoryTab,
  SupplierReconciliationTab,
  supplierHelpers,
  supplierPortalModel,
} = await loadSuppliersModules();

function makeAccess(permissions) {
  return {
    kind: "authenticated",
    scope: "merchant",
    userId: "usr_sup_mgr",
    platformRoles: [],
    merchantId: "m_sup_1",
    merchantRoles: ["OWNER"],
    permissions,
  };
}

const SAMPLE_SUPPLIERS = [
  {
    id: "sup_active_1",
    version: 1,
    merchantId: "m_sup_1",
    name: "义乌直发一厂",
    contactName: "陈厂长",
    contactPhone: "13800001111",
    state: "ACTIVE",
    memberUserIds: ["usr_op_1"],
    apiKeyPrefix: "sk_sup_a",
    note: "16:00截单",
  },
  {
    id: "sup_disabled_2",
    version: 1,
    merchantId: "m_sup_1",
    name: "杭州备选二厂",
    contactName: "王厂长",
    contactPhone: "13900002222",
    state: "DISABLED",
    memberUserIds: [],
    apiKeyPrefix: null,
    note: "盘点暂停",
  },
];

const SAMPLE_DISPATCHES = [
  {
    id: "dsp_1",
    version: 1,
    orderId: "ord_1",
    merchantId: "m_sup_1",
    supplierId: "sup_active_1",
    state: "PARTIALLY_SHIPPED",
    receiver: "刘老板",
    phone: "13700003333",
    address: "杭州市滨江区",
    lines: [{ lineId: "l1", title: "五层纸箱", quantity: 100 }],
    shipped: { l1: 40 },
    pendingAttributionQty: { l1: 10 },
    shippableQty: { l1: 50 },
  },
];

const SAMPLE_REPORT = {
  summary: {
    estimatedShippedCostCents: 125000,
    estimatedReceivedCostCents: null,
    shippedQty: 40,
    refundedOrderCount: 1,
  },
  rows: [
    {
      orderId: "ord_1",
      dispatchId: "dsp_1",
      lineId: "l1",
      supplierName: "义乌直发一厂",
      title: "五层纸箱",
      supplierSkuCode: "FAC-BOX-1",
      orderedQty: 100,
      shippedQty: 40,
      receivedQty: 20,
      pendingAttributionQty: 10,
      pendingUnshippedQty: 5,
      shippableQty: 50,
      dispatchState: "PARTIALLY_SHIPPED",
      shippedCostCents: 125000,
      receivedCostCents: null,
      trackingSummary: "SF123456",
      refundedQty: 2,
    },
  ],
};

function createMiniDomEnv(t) {
  class MiniNode extends EventTarget {
    constructor(nodeType, ownerDocument) {
      super();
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
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    insertBefore(child, before) {
      if (!before) return this.appendChild(child);
      if (child.parentNode) child.parentNode.removeChild(child);
      const idx = this.childNodes.indexOf(before);
      child.parentNode = this;
      if (idx === -1) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx !== -1) this.childNodes.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    get textContent() {
      if (this.nodeType === 3) return this.nodeValue ?? "";
      return this.childNodes.map((c) => c.textContent).join("");
    }
    set textContent(val) {
      for (const c of this.childNodes) c.parentNode = null;
      this.childNodes = [];
      if (val !== "" && val != null) {
        this.appendChild(new MiniText(String(val), this.ownerDocument));
      }
    }
  }
  class MiniText extends MiniNode {
    constructor(text, ownerDocument) {
      super(3, ownerDocument);
      this.nodeValue = String(text);
    }
  }
  class MiniComment extends MiniNode {
    constructor(text, ownerDocument) {
      super(8, ownerDocument);
      this.nodeValue = String(text);
    }
  }
  class MiniElement extends MiniNode {
    constructor(tagName, ownerDocument, namespaceURI = "http://www.w3.org/1999/xhtml") {
      super(1, ownerDocument);
      this.tagName = String(tagName).toUpperCase();
      this.nodeName = this.tagName;
      this.namespaceURI = namespaceURI;
      this.attributes = new Map();
      this.style = {};
      this.hidden = false;
      this.tabIndex = -1;
      this.value = "";
      this.checked = false;
      this.selected = false;
      this.defaultSelected = false;
      this.disabled = false;
      this.className = "";
    }
    get options() {
      const list = [];
      const collect = (node) => {
        for (const child of node.childNodes) {
          if (child.tagName === "OPTION") list.push(child);
          else if (child.childNodes?.length) collect(child);
        }
      };
      collect(this);
      return list;
    }
    setAttribute(name, value) {
      const str = String(value);
      this.attributes.set(name, str);
      if (name === "class") this.className = str;
      if (name === "disabled") this.disabled = true;
      if (name === "tabindex") this.tabIndex = Number(str);
    }
    setAttributeNS(_ns, name, value) {
      this.setAttribute(name, value);
    }
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }
    hasAttribute(name) {
      return this.attributes.has(name);
    }
    removeAttribute(name) {
      this.attributes.delete(name);
      if (name === "disabled") this.disabled = false;
    }
    querySelectorAll() {
      return [];
    }
    focus() {
      if (this.ownerDocument) this.ownerDocument.activeElement = this;
    }
    blur() {}
  }

  const host = new EventTarget();
  host.HTMLElement = MiniElement;
  host.HTMLIFrameElement = class {};
  host.Node = MiniNode;
  host.setTimeout = globalThis.setTimeout.bind(globalThis);
  host.clearTimeout = globalThis.clearTimeout.bind(globalThis);
  host.getComputedStyle = () => ({ display: "block", visibility: "visible" });

  const doc = new MiniNode(9, null);
  doc.ownerDocument = doc;
  doc.defaultView = host;
  doc.activeElement = null;
  doc.documentElement = new MiniElement("HTML", doc);
  doc.body = new MiniElement("BODY", doc);
  doc.documentElement.appendChild(doc.body);
  doc.createElement = (tag) => new MiniElement(tag, doc);
  doc.createElementNS = (ns, tag) => new MiniElement(tag, doc, ns);
  doc.createTextNode = (text) => new MiniText(text, doc);
  doc.createComment = (text) => new MiniComment(text, doc);
  host.document = doc;

  const container = doc.createElement("div");
  doc.body.appendChild(container);

  const savedGlobals = [
    "window",
    "document",
    "HTMLElement",
    "Node",
    "sessionStorage",
    "IS_REACT_ACT_ENVIRONMENT",
  ].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);

  Object.defineProperty(globalThis, "window", { configurable: true, value: host });
  Object.defineProperty(globalThis, "document", { configurable: true, value: doc });
  Object.defineProperty(globalThis, "HTMLElement", { configurable: true, value: MiniElement });
  Object.defineProperty(globalThis, "Node", { configurable: true, value: MiniNode });
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => "tok_sup", setItem: () => {}, removeItem: () => {}, clear: () => {} },
  });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const root = createRoot(container);
  let mounted = true;
  const unmount = () => {
    if (mounted) {
      act(() => root.unmount());
      mounted = false;
    }
  };
  t.after(() => {
    unmount();
    api.clearSession();
    for (const [k, desc] of savedGlobals) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });

  const walk = (node, pred, out = []) => {
    if (node.nodeType === 1 && pred(node)) out.push(node);
    for (const child of node.childNodes) walk(child, pred, out);
    return out;
  };
  const reactProps = (el) => {
    const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
    return key ? el[key] : null;
  };

  return { container, root, unmount, findAll: (pred) => walk(container, pred), reactProps };
}

test("SuppliersPage SSR: disables create button when merchant.staff.manage is absent and enables it when granted", () => {
  const deniedHtml = renderToStaticMarkup(
    React.createElement(SuppliersPage, {
      merchantId: "m_sup_1",
      access: makeAccess(["merchant.order.read"]),
      onNotify: () => {},
    }),
  );
  assert.match(deniedHtml, /代发供应商与对账/);
  assert.match(deniedHtml, /title="需商家成员管理权限"/);
  assert.match(deniedHtml, /disabled=""[^>]*title="需商家成员管理权限"|title="需商家成员管理权限"[^>]*disabled/);

  const grantedHtml = renderToStaticMarkup(
    React.createElement(SuppliersPage, {
      merchantId: "m_sup_1",
      access: makeAccess(["merchant.staff.manage"]),
      onNotify: () => {},
    }),
  );
  assert.doesNotMatch(grantedHtml, /title="需商家成员管理权限"/);
});

test("SuppliersPage RBAC boundary: merchant.staff.manage ONLY skips dispatches/reconciliation queries and disables CSV export", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);

  const requestedUrls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const href = String(url);
    requestedUrls.push(href);
    if (href.includes("view=suppliers")) {
      return Response.json({ data: { items: SAMPLE_SUPPLIERS, nextCursor: null } });
    }
    return Response.json({ data: { items: [], nextCursor: null } });
  });

  await act(async () => {
    dom.root.render(
      React.createElement(SuppliersPage, {
        merchantId: "m_sup_1",
        access: makeAccess(["merchant.staff.manage"]),
        onNotify: () => {},
      }),
    );
    await new Promise((r) => setTimeout(r, 30));
  });

  assert.ok(requestedUrls.some((u) => u.includes("view=suppliers")));
  assert.equal(
    requestedUrls.some((u) => u.includes("view=dispatches")),
    false,
    "without merchant.order.read|ship must NOT query dispatches",
  );
  assert.equal(
    requestedUrls.some((u) => u.includes("/api/reports/supplier-reconciliation")),
    false,
    "without merchant.order.read|ship must NOT query reconciliation report",
  );

  // Management row buttons ARE enabled for ACTIVE supplier, rotate stays disabled for DISABLED supplier
  const rotateButtons = dom.findAll(
    (el) =>
      el.tagName === "BUTTON" &&
      (el.textContent.trim() === "轮换密钥" || el.textContent.trim() === "签发密钥"),
  );
  assert.equal(rotateButtons.length, 2);
  assert.equal(rotateButtons[0].disabled, false, "ACTIVE supplier can rotate key");
  assert.equal(rotateButtons[1].disabled, true, "DISABLED supplier cannot issue key");

  // Switch to reconciliation tab -> 导出对账 CSV button MUST be disabled without merchant.order.*
  const reconTab = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("代发对账单"),
  )[0];
  act(() => dom.reactProps(reconTab).onClick());
  const csvBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("导出对账 CSV"),
  )[0];
  assert.ok(csvBtn);
  assert.equal(csvBtn.disabled, true, "CSV export must be disabled without merchant.order.read|ship");
});

test("SuppliersPage RBAC boundary: merchant.order.read|ship WITHOUT merchant.staff.manage reads dispatches/reconciliation and disables all supplier mutations", async (t) => {
  for (const perm of ["merchant.order.read", "merchant.order.ship"]) {
    await t.test(`permission=${perm}`, async (subT) => {
      const dom = createMiniDomEnv(subT);
      subT.mock.method(api, "isLive", () => true);

      const requestedUrls = [];
      subT.mock.method(globalThis, "fetch", async (url) => {
        const href = String(url);
        requestedUrls.push(href);
        if (href.includes("view=suppliers")) {
          return Response.json({ data: { items: SAMPLE_SUPPLIERS, nextCursor: null } });
        }
        if (href.includes("view=dispatches")) {
          return Response.json({ data: { items: SAMPLE_DISPATCHES, nextCursor: null } });
        }
        if (href.includes("/api/reports/supplier-reconciliation")) {
          return Response.json({ data: SAMPLE_REPORT });
        }
        return Response.json({ data: {} });
      });

      await act(async () => {
        dom.root.render(
          React.createElement(SuppliersPage, {
            merchantId: "m_sup_1",
            access: makeAccess([perm]),
            onNotify: () => {},
          }),
        );
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.ok(requestedUrls.some((u) => u.includes("view=dispatches")));
      assert.ok(requestedUrls.some((u) => u.includes("/api/reports/supplier-reconciliation")));
      // KPI shows 成本不完整 when estimatedReceivedCostCents is null
      assert.match(dom.container.textContent, /成本不完整/);

      // All mutation controls in supplier table MUST be disabled
      for (const label of ["新增代发供应商", "编辑", "绑定账号", "轮换密钥", "吊销", "停用"]) {
        const btn = dom.findAll(
          (el) => el.tagName === "BUTTON" && el.textContent.includes(label),
        )[0];
        assert.ok(btn, `expected button ${label}`);
        assert.equal(btn.disabled, true, `${label} must be disabled without merchant.staff.manage`);
      }

      // Dispatches tab shows PARTIALLY_SHIPPED -> 部分发货
      const dispTab = dom.findAll(
        (el) => el.tagName === "BUTTON" && el.textContent.includes("代发派单"),
      )[0];
      act(() => dom.reactProps(dispTab).onClick());
      assert.match(dom.container.textContent, /部分发货/);
      assert.match(dom.container.textContent, /已发 40 \/ 应发 100 件/);

      // Reconciliation tab enables CSV export and renders refund/tracking annotations
      const reconTab = dom.findAll(
        (el) => el.tagName === "BUTTON" && el.textContent.includes("代发对账单"),
      )[0];
      act(() => dom.reactProps(reconTab).onClick());
      assert.match(dom.container.textContent, /本行已退 2 件/);
      assert.match(dom.container.textContent, /SF123456/);
      const csvBtn = dom.findAll(
        (el) => el.tagName === "BUTTON" && el.textContent.includes("导出对账 CSV"),
      )[0];
      assert.equal(csvBtn.disabled, false, `CSV export must be enabled with ${perm}`);
    });
  }
});

test("SuppliersPage: supplier CRUD, member tag binding, state toggle, key rotation modal and inline revoke work with merchant.staff.manage", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);

  const commands = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const href = String(url);
    if (href.includes("view=suppliers")) {
      return Response.json({ data: { items: SAMPLE_SUPPLIERS, nextCursor: null } });
    }
    if (href.includes("/api/commands/")) {
      const cmd = href.split("/api/commands/")[1];
      commands.push([cmd, JSON.parse(String(init?.body ?? "{}"))]);
      return Response.json({ data: { id: "ok" } });
    }
    if (href.includes("/api-key")) {
      commands.push(["rotateApiKey", href]);
      return Response.json({
        data: {
          supplierId: "sup_active_1",
          apiKey: "sk_live_secret_once",
          apiKeyPrefix: "sk_live_",
        },
      });
    }
    return Response.json({ data: { items: [], nextCursor: null } });
  });

  await act(async () => {
    dom.root.render(
      React.createElement(SuppliersPage, {
        merchantId: "m_sup_1",
        access: makeAccess(["merchant.staff.manage"]),
        onNotify: () => {},
      }),
    );
    await new Promise((r) => setTimeout(r, 30));
  });

  // 1. Open members drawer, paste comma/whitespace separated IDs, submit supplier.setMembers
  const bindBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "绑定账号",
  )[0];
  act(() => dom.reactProps(bindBtn).onClick());
  const draftInput = dom.findAll(
    (el) => el.tagName === "INPUT" && String(el.getAttribute("placeholder") ?? "").includes("usr_xxx"),
  )[0];
  act(() => dom.reactProps(draftInput).onChange({ target: { value: "usr_op_2，usr_op_1; usr_op_3" } }));
  const membersForm = dom.findAll((el) => el.tagName === "FORM")[0];
  await act(async () => {
    await dom.reactProps(membersForm).onSubmit({ preventDefault: () => {} });
    await new Promise((r) => setTimeout(r, 20));
  });
  assert.deepEqual(commands[0], [
    "supplier.setMembers",
    { supplierId: "sup_active_1", memberUserIds: ["usr_op_1", "usr_op_2", "usr_op_3"] },
  ]);

  // 2. Rotate key -> opens one-time plaintext modal
  const rotateBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "轮换密钥",
  )[0];
  await act(async () => {
    await dom.reactProps(rotateBtn).onClick();
    await new Promise((r) => setTimeout(r, 20));
  });
  assert.match(dom.container.textContent, /sk_live_secret_once/);
  const closeKeyBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("我已妥善保存"),
  )[0];
  act(() => dom.reactProps(closeKeyBtn).onClick());

  // 3. Inline revoke confirm -> calls supplier.revokeApiKey
  const revokeBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "吊销",
  )[0];
  act(() => dom.reactProps(revokeBtn).onClick());
  const confirmRevokeBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "确认吊销",
  )[0];
  await act(async () => {
    await dom.reactProps(confirmRevokeBtn).onClick();
    await new Promise((r) => setTimeout(r, 20));
  });
  assert.deepEqual(commands.at(-1), [
    "supplier.revokeApiKey",
    { supplierId: "sup_active_1" },
  ]);
});

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("W2C-04-fix RED/GREEN: handleLoadMoreDispatches guards filterSupplierId switch, merchant switch, and rapid double-click", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);

  const staleFilterPage2 = createDeferred();
  let page2Calls = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    const href = String(url);
    if (href.includes("view=suppliers")) {
      return Response.json({ data: { items: SAMPLE_SUPPLIERS, nextCursor: null } });
    }
    if (href.includes("/api/reports/supplier-reconciliation")) {
      return Response.json({ data: SAMPLE_REPORT });
    }
    if (href.includes("view=dispatches") && href.includes("cursor=cur_all_1")) {
      page2Calls += 1;
      await staleFilterPage2.promise;
      return Response.json({
        data: {
          items: [
            {
              id: "dsp_stale_sup1",
              version: 1,
              orderId: "ord_stale_1",
              merchantId: "m_sup_1",
              supplierId: "sup_disabled_2",
              state: "PENDING",
              receiver: "过期分页客户",
              phone: "13600009999",
              address: "过期地址",
              lines: [{ lineId: "ls1", title: "串筛选商品", quantity: 5 }],
              shipped: {},
            },
          ],
          nextCursor: "cur_stale_2",
        },
      });
    }
    if (href.includes("view=dispatches") && href.includes("supplierId=sup_disabled_2")) {
      return Response.json({
        data: {
          items: [
            {
              id: "dsp_sup2_only",
              version: 1,
              orderId: "ord_sup2",
              merchantId: "m_sup_1",
              supplierId: "sup_disabled_2",
              state: "SHIPPED",
              receiver: "二厂收件人",
              phone: "13600002222",
              address: "杭州",
              lines: [{ lineId: "l2", title: "二厂专供件", quantity: 10 }],
              shipped: { l2: 10 },
            },
          ],
          nextCursor: null,
        },
      });
    }
    if (href.includes("view=dispatches")) {
      return Response.json({
        data: { items: SAMPLE_DISPATCHES, nextCursor: "cur_all_1" },
      });
    }
    return Response.json({ data: {} });
  });

  await act(async () => {
    dom.root.render(
      React.createElement(SuppliersPage, {
        merchantId: "m_sup_1",
        access: makeAccess(["merchant.order.read"]),
        onNotify: () => {},
      }),
    );
    await new Promise((r) => setTimeout(r, 30));
  });

  const dispTab = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("代发派单"),
  )[0];
  act(() => dom.reactProps(dispTab).onClick());

  const loadMoreBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "加载更多",
  )[0];
  assert.ok(loadMoreBtn);

  // Rapid same-frame double click must fire ONLY 1 cursor fetch
  act(() => {
    dom.reactProps(loadMoreBtn).onClick();
    dom.reactProps(loadMoreBtn).onClick();
  });
  assert.equal(page2Calls, 1, "rapid double-click on 加载更多 must send only 1 request");

  // Switch supplier filter while previous page 2 is still in-flight
  const supSelect = dom.findAll(
    (el) => el.tagName === "SELECT" && el.getAttribute("aria-label") === "按供应商筛选",
  )[0];
  assert.ok(supSelect);
  await act(async () => {
    dom.reactProps(supSelect).onChange({ target: { value: "sup_disabled_2" } });
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.match(dom.container.textContent, /二厂专供件/);

  // Stale page 2 from unfiltered query resolves late -> MUST NOT pollute sup_disabled_2 view or overwrite null cursor
  await act(async () => {
    staleFilterPage2.resolve();
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.doesNotMatch(
    dom.container.textContent,
    /串筛选商品/,
    "stale unfiltered page 2 must NOT append into filtered supplier dispatches",
  );
  const strayLoadMore = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "加载更多",
  );
  assert.equal(strayLoadMore.length, 0, "stale cursor must NOT overwrite null cursor after filter change");
});

test("W2C-04-fix RED/GREEN: synchronous re-entry guard prevents duplicate key rotation and form creation on rapid double-click", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);

  const rotateDeferred = createDeferred();
  const createDeferredReq = createDeferred();
  let rotateCalls = 0;
  let createCalls = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    const href = String(url);
    if (href.includes("view=suppliers")) {
      return Response.json({ data: { items: SAMPLE_SUPPLIERS, nextCursor: null } });
    }
    if (href.includes("/api-key")) {
      rotateCalls += 1;
      await rotateDeferred.promise;
      return Response.json({
        data: {
          supplierId: "sup_active_1",
          apiKey: `sk_rot_${rotateCalls}`,
          apiKeyPrefix: "sk_rot_",
        },
      });
    }
    if (href.includes("/api/commands/supplier.create")) {
      createCalls += 1;
      await createDeferredReq.promise;
      return Response.json({ data: { id: `sup_new_${createCalls}` } });
    }
    return Response.json({ data: { items: [], nextCursor: null } });
  });

  await act(async () => {
    dom.root.render(
      React.createElement(SuppliersPage, {
        merchantId: "m_sup_1",
        access: makeAccess(["merchant.staff.manage"]),
        onNotify: () => {},
      }),
    );
    await new Promise((r) => setTimeout(r, 30));
  });

  // 1. Rapid double-click on 轮换密钥
  const rotateBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "轮换密钥",
  )[0];
  act(() => {
    dom.reactProps(rotateBtn).onClick();
    dom.reactProps(rotateBtn).onClick();
  });
  await act(async () => {
    rotateDeferred.resolve();
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.equal(rotateCalls, 1, "rapid double-click on 轮换密钥 must issue exactly 1 API key");

  // Close key modal, open create drawer, fire onSubmit twice synchronously
  const closeKeyBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("我已妥善保存"),
  )[0];
  act(() => dom.reactProps(closeKeyBtn).onClick());

  const addBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("新增代发供应商"),
  )[0];
  act(() => dom.reactProps(addBtn).onClick());

  const nameInput = dom.findAll(
    (el) => el.tagName === "INPUT" && String(el.getAttribute("placeholder") ?? "").includes("直发一厂"),
  )[0];
  act(() => dom.reactProps(nameInput).onChange({ target: { value: "双点防重测试厂" } }));

  const form = dom.findAll((el) => el.tagName === "FORM")[0];
  act(() => {
    dom.reactProps(form).onSubmit({ preventDefault: () => {} });
    dom.reactProps(form).onSubmit({ preventDefault: () => {} });
  });
  await act(async () => {
    createDeferredReq.resolve();
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.equal(createCalls, 1, "double submit on SupplierFormDrawer must send exactly 1 supplier.create");
});

test("W2C-04-fix RED/GREEN: SupplierApiKeyModal clears copy-feedback timer on unmount and rapid re-copy", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(globalThis, "fetch", async (url) => {
    const href = String(url);
    if (href.includes("view=suppliers")) {
      return Response.json({
        data: {
          items: [
            {
              id: "sup_timer_1",
              version: 1,
              merchantId: "m_sup_1",
              name: "定时清理测试厂",
              state: "ACTIVE",
              memberUserIds: [],
              apiKeyPrefix: "sk_old",
            },
          ],
          nextCursor: null,
        },
      });
    }
    if (href.includes("/api/suppliers/sup_timer_1/api-key")) {
      return Response.json({
        data: {
          supplierId: "sup_timer_1",
          apiKey: "sk_sup_live_timer_123",
          apiKeyPrefix: "sk_new",
        },
      });
    }
    return Response.json({ data: { items: [], nextCursor: null } });
  });

  const timers = new Map();
  let seq = 0;
  globalThis.window.setTimeout = (fn, delay) => {
    const id = ++seq;
    timers.set(id, { fn, delay });
    return id;
  };
  globalThis.window.clearTimeout = (id) => {
    timers.delete(id);
  };
  const origNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { clipboard: { writeText: async () => {} } },
  });
  t.after(() => {
    if (origNav) Object.defineProperty(globalThis, "navigator", origNav);
    else delete globalThis.navigator;
  });

  await act(async () => {
    dom.root.render(
      React.createElement(SuppliersPage, {
        merchantId: "m_sup_1",
        access: makeAccess(["merchant.staff.manage"]),
        onNotify: () => {},
      }),
    );
    await new Promise((r) => setTimeout(r, 30));
  });

  const rotateBtn = dom.findAll(
    (el) =>
      el.tagName === "BUTTON" &&
      (el.textContent.trim() === "轮换密钥" || el.textContent.trim() === "签发密钥"),
  )[0];
  assert.ok(rotateBtn, "expected rotate/issue key button");
  await act(async () => {
    await dom.reactProps(rotateBtn).onClick();
  });

  const copyIdBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("复制 ID"),
  )[0];
  const copyKeyBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("复制密钥"),
  )[0];
  assert.ok(copyIdBtn && copyKeyBtn);

  await act(async () => {
    await dom.reactProps(copyIdBtn).onClick();
    await dom.reactProps(copyKeyBtn).onClick();
  });
  assert.equal(timers.size, 1, "rapid re-copy must clear previous copy timer instead of stacking");

  // Closing modal must clear the active copy timer
  const closeBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("我已妥善保存"),
  )[0];
  act(() => dom.reactProps(closeBtn).onClick());
  assert.equal(timers.size, 0, "unmounting SupplierApiKeyModal must clear pending copy timer");
});

test("W2C-04-fix GREEN: rotate key preserves mutex across tab switches and still fires toast across slow reload skeleton", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);

  let rotateCalls = 0;
  let loadCount = 0;
  const rotateGate = createDeferred();
  const reloadGate = createDeferred();
  const notifications = [];

  t.mock.method(globalThis, "fetch", async (url) => {
    const href = String(url);
    if (href.includes("view=suppliers")) {
      loadCount += 1;
      if (loadCount >= 2) await reloadGate.promise;
      return Response.json({
        data: {
          items: [
            {
              id: "sup_tab_1",
              version: 1,
              merchantId: "m_sup_tab",
              name: "切页防重厂",
              state: "ACTIVE",
              memberUserIds: [],
              apiKeyPrefix: "sk_old",
            },
          ],
          nextCursor: null,
        },
      });
    }
    if (href.includes("/api/suppliers/sup_tab_1/api-key")) {
      rotateCalls += 1;
      await rotateGate.promise;
      return Response.json({
        data: {
          supplierId: "sup_tab_1",
          apiKey: "sk_sup_live_new_999",
          apiKeyPrefix: "sk_new",
        },
      });
    }
    if (href.includes("view=fulfillmentDispatches")) {
      return Response.json({ data: { items: [], nextCursor: null } });
    }
    if (href.includes("/api/reports/supplier-reconciliation")) {
      return Response.json({
        data: { rows: [], summary: { totalDispatches: 0, totalQty: 0, totalCostCents: 0 } },
      });
    }
    return Response.json({ data: {} });
  });

  await act(async () => {
    dom.root.render(
      React.createElement(SuppliersPage, {
        merchantId: "m_sup_tab",
        access: makeAccess(["merchant.staff.manage", "merchant.order.read"]),
        onNotify: (msg) => notifications.push(msg),
      }),
    );
    await new Promise((r) => setTimeout(r, 30));
  });

  const findRotateBtn = () =>
    dom.findAll((el) => el.tagName === "BUTTON" && el.textContent.trim() === "轮换密钥")[0];
  const findTabBtn = (label) =>
    dom.findAll(
      (el) =>
        el.tagName === "BUTTON" &&
        !el.textContent.includes("新增") &&
        el.textContent.includes(label),
    )[0];

  const btn1 = findRotateBtn();
  assert.ok(btn1, "expected rotate key button");
  act(() => dom.reactProps(btn1).onClick());
  assert.equal(rotateCalls, 1);

  // Switch away to dispatches tab and back to suppliers while rotate is still in flight
  act(() => dom.reactProps(findTabBtn("代发派单")).onClick());
  act(() => dom.reactProps(findTabBtn("代发供应商")).onClick());

  const btnAfterSwitch = findRotateBtn();
  assert.ok(btnAfterSwitch, "expected rotate key button after switching back");
  act(() => dom.reactProps(btnAfterSwitch).onClick());
  assert.equal(rotateCalls, 1, "tab switch while rotate is in flight must NOT bypass keyOpBusyRef mutex");

  // Resolve rotate -> triggers loadAll() which mounts skeleton and unmounts SupplierDirectoryTab
  await act(async () => {
    rotateGate.resolve();
    await new Promise((r) => setTimeout(r, 20));
  });
  // Resolve slow reload -> toast MUST still fire even though SupplierDirectoryTab unmounted during loading skeleton
  await act(async () => {
    reloadGate.resolve();
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.ok(
    notifications.some((m) => m.includes("已签发新的打单回调密钥")),
    `expected success toast after slow reload skeleton, got: ${JSON.stringify(notifications)}`,
  );
});

test("Issues #319/#321 Part 2: formatTrackingSummary and SupplierReconciliationTab localize tracking source enums without leaking SUPPLIER_PORTAL", () => {
  assert.equal(
    supplierHelpers.formatTrackingSummary("顺丰速运:SF9988776655(SUPPLIER_PORTAL)"),
    "顺丰速运 SF9988776655（代发门户）",
  );
  assert.equal(
    supplierHelpers.formatTrackingSummary("圆通速递:YT100200300(SUPPLIER_API)"),
    "圆通速递 YT100200300（API 回传）",
  );
  assert.equal(
    supplierHelpers.formatTrackingSummary("中通快递:ZTO888(OPS_MANUAL)"),
    "中通快递 ZTO888（运营补录）",
  );
  assert.equal(
    supplierHelpers.formatTrackingSummary("极兔速递:JT555(E_WAYBILL)"),
    "极兔速递 JT555（电子面单）",
  );
  assert.equal(
    supplierHelpers.formatTrackingSummary(
      "顺丰速运:SF111(SUPPLIER_PORTAL); 圆通速递:YT222(E_WAYBILL)",
    ),
    "顺丰速运 SF111（代发门户）；圆通速递 YT222（电子面单）",
  );
  assert.equal(supplierHelpers.formatTrackingSummary("SF123456"), "SF123456");
  assert.equal(
    supplierHelpers.formatTrackingSummary("韵达快递:YD001(CUSTOM_FEED)"),
    "韵达快递 YD001（CUSTOM_FEED）",
  );
  assert.equal(supplierHelpers.formatTrackingSummary(""), "");
  assert.equal(supplierHelpers.formatTrackingSummary(null), "");
  assert.strictEqual(
    supplierHelpers.TRACKING_SOURCE_LABELS,
    supplierPortalModel.trackingSourceText,
    "merchant reconciliation and supplier portal must share a single TRACKING_SOURCE_LABEL source of truth",
  );
  assert.deepEqual(supplierPortalModel.trackingSourceText, {
    SUPPLIER_PORTAL: "代发门户",
    SUPPLIER_API: "API 回传",
    OPS_MANUAL: "运营补录",
    E_WAYBILL: "电子面单",
  });

  const html = renderToStaticMarkup(
    React.createElement(SupplierReconciliationTab, {
      report: {
        summary: {
          estimatedShippedCostCents: 10000,
          estimatedReceivedCostCents: 10000,
          shippedQty: 10,
          refundedOrderCount: 0,
        },
        rows: [
          {
            orderId: "ord_recon_1",
            dispatchId: "disp_recon_1",
            lineId: "l1",
            supplierName: "义乌直发一厂",
            title: "五层纸箱",
            supplierSkuCode: "FAC-BOX-1",
            orderedQty: 10,
            shippedQty: 10,
            receivedQty: 10,
            pendingAttributionQty: 0,
            pendingUnshippedQty: 0,
            shippableQty: 0,
            dispatchState: "SHIPPED",
            shippedCostCents: 10000,
            receivedCostCents: 10000,
            trackingSummary:
              "顺丰速运:SF9988776655(SUPPLIER_PORTAL); 圆通速递:YT100200300(SUPPLIER_API); 极兔速递:JT555(E_WAYBILL)",
            refundedQty: 0,
          },
        ],
      },
    }),
  );
  assert.ok(html.includes("顺丰速运 SF9988776655"));
  assert.ok(html.includes("代发门户"));
  assert.ok(html.includes("API 回传"));
  assert.ok(html.includes("电子面单"));
  assert.ok(!html.includes("SUPPLIER_PORTAL"), "must not leak raw SUPPLIER_PORTAL enum");
  assert.ok(!html.includes("SUPPLIER_API"), "must not leak raw SUPPLIER_API enum");
  assert.ok(!html.includes("E_WAYBILL"), "must not leak raw E_WAYBILL enum");
});

test("Issue #319 Part 1: SupplierDirectoryTab formats 36-char usr_* operators into short IDs with +N overflow and full title", () => {
  const rawUid1 = "usr_ec4f724d11223344556677889900aabb";
  const rawUid2 = "usr_91ab3322445566778899aabbccddeeff";
  const rawUid3 = "usr_7766554433221100ffeeddccbbaa9988";

  const formatted = supplierHelpers.formatSupplierOperators([rawUid1, rawUid2, rawUid3]);
  assert.equal(formatted.text, "#EC4F724D、#91AB3322 +1");
  assert.equal(formatted.title, `${rawUid1}、${rawUid2}、${rawUid3}`);
  assert.deepEqual(supplierHelpers.formatSupplierOperators([]), { text: "暂未绑定门户账号" });

  const html = renderToStaticMarkup(
    React.createElement(SupplierDirectoryTab, {
      effectiveMerchantId: "mer_1",
      keyOpBusy: false,
      keyOpBusyRef: { current: false },
      onKeyOpBusyChange: () => {},
      isPageActive: () => true,
      suppliers: [
        {
          ...SAMPLE_SUPPLIERS[0],
          memberUserIds: [rawUid1, rawUid2, rawUid3],
        },
      ],
      canManageSuppliers: true,
      onEdit: () => {},
      onManageMembers: () => {},
      onToggleState: () => {},
      onKeyIssued: () => {},
      onLiveMutated: async () => {},
      onMockMutated: () => {},
      onNotify: () => {},
    }),
  );
  assert.ok(html.includes("3 个操作员"));
  assert.ok(html.includes("#EC4F724D、#91AB3322 +1"));
  assert.ok(html.includes(`title="${rawUid1}、${rawUid2}、${rawUid3}"`));
  const textOnly = html.replace(/<[^>]+>/g, " ");
  assert.ok(!textOnly.includes(rawUid1), "must not render raw 36-char usr_* ID directly in table cell text");
});

test("Issues #322/#319/#321 CSS regression: sidebar switcher uses high-contrast light surface and supplier tables enforce containment & wrapping", () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const switcherCss = fs.readFileSync(
    path.join(repoRoot, "clients/admin-web/src/styles/merchant/07-responsive-and-f2.css"),
    "utf8",
  );
  const switcherSectionStart = switcherCss.indexOf("/* Sidebar Multi-Merchant Shop Switcher */");
  const switcherSectionEnd = switcherCss.indexOf("/* Dirty-Form Guard", switcherSectionStart);
  assert.ok(switcherSectionStart >= 0 && switcherSectionEnd > switcherSectionStart);
  const switcherBlock = switcherCss.slice(switcherSectionStart, switcherSectionEnd);
  const tokensCss = fs.readFileSync(
    path.join(repoRoot, "clients/admin-web/src/styles/00-design-tokens.css"),
    "utf8",
  );
  const tokenMap = new Map();
  for (const [, name, val] of tokensCss.matchAll(/(--[a-zA-Z0-9_-]+):\s*([^;]+);/g)) {
    tokenMap.set(name, val.trim());
  }
  const resolvedSwitcherBlock = switcherBlock.replace(/var\((--[a-zA-Z0-9_-]+)\)/g, (m, name) => tokenMap.get(name) ?? m);

  assert.ok(switcherBlock.includes("background: var(--palette-slate-50);"));
  assert.ok(switcherBlock.includes("border: 1px solid var(--palette-slate-300);"));
  assert.ok(switcherBlock.includes("color: var(--palette-slate-900);"));
  assert.ok(resolvedSwitcherBlock.includes("background: #f8fafc;"));
  assert.ok(resolvedSwitcherBlock.includes("border: 1px solid #cbd5e1;"));
  assert.ok(resolvedSwitcherBlock.includes("color: #0f172a;"));
  assert.ok(switcherBlock.includes(".supplier-shop-switcher-box:focus-within"));
  assert.ok(!resolvedSwitcherBlock.includes("rgba(255, 255, 255, 0.08)"));
  assert.ok(!resolvedSwitcherBlock.includes("rgba(255, 255, 255, 0.14)"));
  assert.ok(!/color:\s*#ffffff/i.test(resolvedSwitcherBlock), "switcher must not use white text on light sidebar");
  assert.ok(!/color:\s*#f8fafc/i.test(resolvedSwitcherBlock), "switcher must not use #f8fafc text on light sidebar");

  const merchantEntry = fs.readFileSync(
    path.join(repoRoot, "clients/admin-web/src/merchant.css"),
    "utf8",
  );
  assert.ok(merchantEntry.includes("08-ui-polish.css"));

  const polishCss = fs.readFileSync(
    path.join(repoRoot, "clients/admin-web/src/styles/merchant/08-ui-polish.css"),
    "utf8",
  );
  assert.ok(polishCss.includes(".suppliers-manage-table .supplier-table-row > span:not(.offer-actions)"));
  assert.ok(polishCss.includes("text-overflow: ellipsis"));
  assert.ok(polishCss.includes(".suppliers-recon-table .recon-tracking-no"));
  assert.ok(polishCss.includes("overflow-wrap: anywhere"));
});
