import assert from "node:assert/strict";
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

async function loadInquiriesModules() {
  const entry = "virtual:inquiries-page-test";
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
            name: "inquiries-page-test-entry",
            resolveId(id) {
              if (id === entry) return "\0" + entry;
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export { api } from "/@fs/${srcRoot}services/api.ts";`,
                  `export { InquiriesPage } from "/@fs/${srcRoot}pages/merchant/InquiriesPage.tsx";`,
                  `export * as inquiryHelpers from "/@fs/${srcRoot}pages/merchant/inquiries/inquiryHelpers.ts";`,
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

const { api, InquiriesPage, inquiryHelpers } = await loadInquiriesModules();

const SAMPLE_PRODUCTS = [
  {
    id: "lot_1",
    listingId: "lst_1",
    title: "304不锈钢保温桶清仓批次",
    mode: "clearance",
    status: "PUBLISHED",
    merchantId: "m_inq_1",
    merchantName: "星光商行",
    category: "KITCHEN",
    price: 45,
    stock: 120,
    sold: 0,
    updatedAt: "2026-12-01 10:00",
    cover: "保",
    accent: "steel",
    specs: "20L加厚款",
  },
];

const futureIso = (hours) =>
  new Date(Date.now() + hours * 3600_000).toISOString();
const pastIso = (hours) =>
  new Date(Date.now() - hours * 3600_000).toISOString();

function makeSampleQuotes() {
  return [
    {
      id: "qt_wait_1",
      lotId: "lot_1",
      merchantId: "m_inq_1",
      buyer: "采购商 #A001",
      buyerId: "usr_b1",
      product: "304不锈钢保温桶清仓批次",
      quantity: 50,
      unit: "个",
      target: 38,
      status: "待回复",
      rawState: "REQUESTED",
      expires: "—",
      expiresAtIso: futureIso(20),
      message: "整批拿货能否含税运",
      createdAt: "2026-12-03 14:00",
    },
    {
      id: "qt_quoted_1",
      lotId: "lot_1",
      merchantId: "m_inq_1",
      buyer: "采购商 #B002",
      buyerId: "usr_b2",
      product: "304不锈钢保温桶清仓批次",
      quantity: 30,
      unit: "个",
      target: 40,
      status: "已报价",
      rawState: "ISSUED",
      expires: "2026-12-08 10:00",
      expiresAtIso: futureIso(72),
      createdAt: "2026-12-03 15:00",
    },
    {
      id: "qt_expired_1",
      lotId: "lot_1",
      merchantId: "m_inq_1",
      buyer: "采购商 #C003",
      buyerId: "usr_b3",
      product: "过期货品批次",
      quantity: 10,
      unit: "箱",
      target: 100,
      status: "已报价",
      rawState: "ISSUED",
      expires: "2026-12-01 00:00",
      expiresAtIso: pastIso(5),
      createdAt: "2026-11-30 10:00",
    },
    {
      id: "qt_deal_1",
      lotId: "lot_1",
      merchantId: "m_inq_1",
      buyer: "采购商 #D004",
      buyerId: "usr_b4",
      product: "304不锈钢保温桶清仓批次",
      quantity: 20,
      unit: "个",
      target: 41,
      status: "已接受",
      rawState: "ACCEPTED",
      expires: "—",
      expiresAtIso: futureIso(72),
      createdAt: "2026-12-02 11:00",
    },
  ];
}

function makeAccess(permissions) {
  return {
    kind: "authenticated",
    scope: "merchant",
    userId: "usr_m_1",
    platformRoles: [],
    merchantId: "m_inq_1",
    merchantRoles: ["CATALOG"],
    permissions,
  };
}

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
      this.disabled = false;
      this.className = "";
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
    value: { getItem: () => "tok_inq", setItem: () => {}, removeItem: () => {}, clear: () => {} },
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

test("InquiriesPage SSR: resolves expired ISSUED quote to 已关闭/CLOSED, computes KPI counts, and shows loading skeleton", () => {
  const quotes = makeSampleQuotes();
  const html = renderToStaticMarkup(
    React.createElement(InquiriesPage, {
      quotes,
      products: SAMPLE_PRODUCTS,
      merchantId: "m_inq_1",
      merchantName: "星光商行",
      access: makeAccess(["merchant.quote.reply"]),
      onQuoteChange: () => {},
      onNotify: () => {},
    }),
  );
  assert.match(html, /客户询盘与看货预约/);
  assert.match(html, /清仓议价单 \(4\)/);
  assert.match(html, /1 待报价/);
  assert.match(html, /304不锈钢保温桶清仓批次/);
  assert.match(html, /去报价/);
  // qt_expired_1 is classified under CLOSED (1), not QUOTED (1)
  assert.match(html, /已关闭[\s\S]*?1/);

  const loadingHtml = renderToStaticMarkup(
    React.createElement(InquiriesPage, {
      quotes: [],
      products: [],
      merchantId: "m_inq_1",
      loading: true,
      access: makeAccess([]),
      onQuoteChange: () => {},
      onNotify: () => {},
    }),
  );
  assert.match(loadingHtml, /导出议价单 CSV/);
  assert.match(loadingHtml, /disabled/);
});

test("InquiriesPage: quote reply drawer enforces merchant.quote.reply permission and submits valid quote", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: { items: [], nextCursor: null } }));
  t.mock.method(api, "issueQuote", async (quote, payload) => ({
    ...quote,
    status: "已报价",
    quoted: Number(payload.unitPrice) * quote.quantity,
    expiresAtIso: payload.expiresAt,
  }));
  const changed = [];
  const notices = [];
  const quotes = makeSampleQuotes();

  // 1. Without merchant.quote.reply permission -> button disabled & error message shown
  act(() => {
    dom.root.render(
      React.createElement(InquiriesPage, {
        quotes,
        products: SAMPLE_PRODUCTS,
        merchantId: "m_inq_1",
        merchantName: "星光商行",
        access: makeAccess(["merchant.order.read"]),
        onQuoteChange: (q) => changed.push(q),
        onNotify: (msg, tone) => notices.push([msg, tone]),
      }),
    );
  });

  const replyBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "去报价",
  )[0];
  assert.ok(replyBtn, "expected 去报价 button");
  act(() => {
    dom.reactProps(replyBtn).onClick({ stopPropagation: () => {} });
  });
  assert.match(dom.container.textContent, /当前账号没有报价权限/);
  const submitDenied = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "提交报价",
  )[0];
  assert.equal(submitDenied.disabled, true);

  // 2. With merchant.quote.reply permission -> submit issues quote and calls onQuoteChange
  act(() => {
    dom.root.render(
      React.createElement(InquiriesPage, {
        quotes,
        products: SAMPLE_PRODUCTS,
        merchantId: "m_inq_1",
        merchantName: "星光商行",
        access: makeAccess(["merchant.quote.reply"]),
        onQuoteChange: (q) => changed.push(q),
        onNotify: (msg, tone) => notices.push([msg, tone]),
      }),
    );
  });
  const submitAllowed = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "提交报价",
  )[0];
  assert.equal(submitAllowed.disabled, false);

  await act(async () => {
    dom.reactProps(submitAllowed).onClick();
    await new Promise((r) => setTimeout(r, 20));
  });
  assert.equal(changed.length, 1);
  assert.equal(changed[0].id, "qt_wait_1");
  assert.equal(changed[0].status, "已报价");
  assert.ok(notices.some(([m, tone]) => m.includes("专属报价已发送") && tone === "success"));
});

test("InquiriesPage: appointments scene loads live appointments, enforces reply RBAC, validates decline reason, and confirms reception", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);

  const replyCalls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const href = String(url);
    if (href.includes("view=appointments")) {
      return Response.json({
        data: {
          items: [
            {
              id: "apt_1",
              version: 1,
              lotId: "lot_1",
              merchantId: "m_inq_1",
              buyerName: "王经理",
              buyerPhone: "13900139000",
              requestedAt: "2026-12-06T02:00:00Z",
              message: "周六上午带卡车来看货",
              state: "REQUESTED",
              reply: "",
            },
          ],
          nextCursor: null,
        },
      });
    }
    if (href.includes("/api/commands/appointment.reply")) {
      const body = JSON.parse(String(init?.body ?? "{}"));
      replyCalls.push(body);
      return Response.json({
        data: {
          id: "apt_1",
          version: 2,
          lotId: "lot_1",
          merchantId: "m_inq_1",
          buyerName: "王经理",
          buyerPhone: "13900139000",
          requestedAt: "2026-12-06T02:00:00Z",
          message: "周六上午带卡车来看货",
          state: body.accept ? "ACCEPTED" : "DECLINED",
          reply: body.reply,
        },
      });
    }
    return Response.json({ data: { items: [], nextCursor: null } });
  });

  const notices = [];
  await act(async () => {
    dom.root.render(
      React.createElement(InquiriesPage, {
        quotes: makeSampleQuotes(),
        products: SAMPLE_PRODUCTS,
        merchantId: "m_inq_1",
        merchantName: "星光商行",
        access: makeAccess(["merchant.clearance.edit"]),
        onQuoteChange: () => {},
        onNotify: (msg, tone) => notices.push([msg, tone]),
      }),
    );
    await new Promise((r) => setTimeout(r, 30));
  });

  // Switch to appointments scene
  const aptSceneTab = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("实地看货预约"),
  )[0];
  assert.ok(aptSceneTab);
  act(() => {
    dom.reactProps(aptSceneTab).onClick();
  });

  assert.match(dom.container.textContent, /304不锈钢保温桶清仓批次/);
  assert.match(dom.container.textContent, /周六上午带卡车来看货/);

  // Open appointment reply drawer
  const openAptBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "回复接待",
  )[0];
  assert.ok(openAptBtn);
  act(() => {
    dom.reactProps(openAptBtn).onClick({ stopPropagation: () => {} });
  });

  // Decline without text shows validation error
  const declineBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "婉拒改期",
  )[0];
  assert.equal(declineBtn.disabled, false);
  await act(async () => {
    dom.reactProps(declineBtn).onClick();
  });
  assert.match(dom.container.textContent, /婉拒或协商改期时请点选或填写说明原因/);
  assert.equal(replyCalls.length, 0);

  // Confirm reception uses default accept preset when textarea is empty
  const acceptBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "确认接待",
  )[0];
  await act(async () => {
    dom.reactProps(acceptBtn).onClick();
    await new Promise((r) => setTimeout(r, 20));
  });
  assert.equal(replyCalls.length, 1);
  assert.equal(replyCalls[0].accept, true);
  assert.match(replyCalls[0].reply, /已安排仓管接待/);
  assert.match(dom.container.textContent, /已确认接待/);
  assert.ok(notices.some(([m]) => m.includes("已确认接待该场实地看货预约")));
});

test("inquiryHelpers: filters quotes and appointments, counts expiring soon, and resolves fallback visual product", () => {
  const quotes = makeSampleQuotes();
  const counts = inquiryHelpers.computeQuoteCounts(quotes);
  assert.deepEqual(counts, { WAIT: 1, QUOTED: 2, DEAL: 1, CLOSED: 0 });
  assert.equal(inquiryHelpers.filterQuotes(quotes, "WAIT", "含税运").length, 1);
  assert.equal(inquiryHelpers.filterQuotes(quotes, "WAIT", "不存在").length, 0);
  assert.equal(inquiryHelpers.countExpiringSoonQuotes(quotes, Date.now()), 1);

  const matched = inquiryHelpers.quoteVisualProduct(quotes[0], SAMPLE_PRODUCTS, "星光商行");
  assert.equal(matched.id, "lot_1");
  const fallback = inquiryHelpers.quoteVisualProduct(
    { ...quotes[0], id: "qt_x", lotId: "lot_missing", product: "独立尾货" },
    SAMPLE_PRODUCTS,
    "星光商行",
  );
  assert.equal(fallback.id, "qt_x");
  assert.equal(fallback.title, "独立尾货");

  const apts = [
    {
      id: "a1",
      version: 1,
      lotId: "lot_1",
      lotTitle: "保温桶",
      merchantId: "m_inq_1",
      buyerDisplay: "张总 13800001111",
      requestedAt: "2026-12-06T02:00:00Z",
      message: "验货",
      state: "REQUESTED",
      reply: "",
    },
    {
      id: "a2",
      version: 2,
      lotId: "lot_2",
      lotTitle: "纸箱",
      merchantId: "m_inq_1",
      buyerDisplay: "李总 13800002222",
      requestedAt: "2026-12-07T02:00:00Z",
      message: "看仓库",
      state: "DECLINED",
      reply: "改约次日",
    },
  ];
  assert.deepEqual(inquiryHelpers.computeAppointmentCounts(apts), {
    ALL: 2,
    REQUESTED: 1,
    CONFIRMED: 0,
    DECLINED: 1,
  });
  assert.equal(inquiryHelpers.filterAppointments(apts, "DECLINED", "改约").length, 1);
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

test("W2C-03-fix RED/GREEN: handleLoadMoreAppointments discards stale page after merchant switch and prevents duplicate same-frame pagination", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);

  const page2MerchantA = createDeferred();
  let merchantACursorCalls = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    const href = String(url);
    if (href.includes("merchantId=m_A") && href.includes("cursor=cur_A1")) {
      merchantACursorCalls += 1;
      await page2MerchantA.promise;
      return Response.json({
        data: {
          items: [
            {
              id: "apt_A_page2",
              version: 1,
              lotId: "lot_A2",
              merchantId: "m_A",
              buyerName: "泄露客户A2",
              buyerPhone: "13800000002",
              requestedAt: "2026-12-06T02:00:00Z",
              message: "来自商家A第2页",
              state: "REQUESTED",
              reply: "",
            },
          ],
          nextCursor: "cur_A2",
        },
      });
    }
    if (href.includes("merchantId=m_A")) {
      return Response.json({
        data: {
          items: [
            {
              id: "apt_A_1",
              version: 1,
              lotId: "lot_A1",
              merchantId: "m_A",
              buyerName: "客户A1",
              buyerPhone: "13800000001",
              requestedAt: "2026-12-06T01:00:00Z",
              message: "商家A第一页",
              state: "REQUESTED",
              reply: "",
            },
          ],
          nextCursor: "cur_A1",
        },
      });
    }
    if (href.includes("merchantId=m_B")) {
      return Response.json({
        data: {
          items: [
            {
              id: "apt_B_1",
              version: 1,
              lotId: "lot_B1",
              merchantId: "m_B",
              buyerName: "客户B1",
              buyerPhone: "13800000009",
              requestedAt: "2026-12-07T01:00:00Z",
              message: "商家B唯一记录",
              state: "REQUESTED",
              reply: "",
            },
          ],
          nextCursor: null,
        },
      });
    }
    return Response.json({ data: { items: [], nextCursor: null } });
  });

  await act(async () => {
    dom.root.render(
      React.createElement(InquiriesPage, {
        quotes: [],
        products: [],
        merchantId: "m_A",
        access: makeAccess(["merchant.quote.reply"]),
        onQuoteChange: () => {},
        onNotify: () => {},
      }),
    );
    await new Promise((r) => setTimeout(r, 30));
  });

  const aptTab = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("实地看货预约"),
  )[0];
  act(() => {
    dom.reactProps(aptTab).onClick();
  });

  const loadMoreBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "加载更多",
  )[0];
  assert.ok(loadMoreBtn, "expected 加载更多 button for merchant A");

  // Rapid same-frame double click must fire ONLY 1 cursor request
  act(() => {
    dom.reactProps(loadMoreBtn).onClick();
    dom.reactProps(loadMoreBtn).onClick();
  });
  assert.equal(merchantACursorCalls, 1, "rapid double-click on 加载更多 must send only 1 request");

  // Switch to merchant B while merchant A page 2 is still in-flight
  await act(async () => {
    dom.root.render(
      React.createElement(InquiriesPage, {
        quotes: [],
        products: [],
        merchantId: "m_B",
        access: makeAccess(["merchant.quote.reply"]),
        onQuoteChange: () => {},
        onNotify: () => {},
      }),
    );
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.match(dom.container.textContent, /商家B唯一记录/);

  // Now merchant A's stale page 2 resolves late -> MUST NOT pollute merchant B
  await act(async () => {
    page2MerchantA.resolve();
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.doesNotMatch(
    dom.container.textContent,
    /来自商家A第2页/,
    "stale merchant A page 2 must NOT bleed into merchant B appointments",
  );
  const strayLoadMore = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "加载更多",
  );
  assert.equal(
    strayLoadMore.length,
    0,
    "stale merchant A nextCursor must NOT overwrite merchant B null cursor",
  );
});

test("W2C-03-fix RED/GREEN: AppointmentReplyDrawer synchronous re-entry guard blocks rapid double-click and accept+decline race", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => true);

  const replyDeferred = createDeferred();
  let replyCount = 0;
  t.mock.method(globalThis, "fetch", async (url) => {
    const href = String(url);
    if (href.includes("view=appointments")) {
      return Response.json({
        data: {
          items: [
            {
              id: "apt_race_1",
              version: 1,
              lotId: "lot_1",
              merchantId: "m_inq_1",
              buyerName: "赵总",
              buyerPhone: "13911112222",
              requestedAt: "2026-12-06T02:00:00Z",
              message: "申请看货",
              state: "REQUESTED",
              reply: "",
            },
          ],
          nextCursor: null,
        },
      });
    }
    if (href.includes("/api/commands/appointment.reply")) {
      replyCount += 1;
      await replyDeferred.promise;
      return Response.json({
        data: {
          id: "apt_race_1",
          version: 2,
          lotId: "lot_1",
          merchantId: "m_inq_1",
          buyerName: "赵总",
          buyerPhone: "13911112222",
          requestedAt: "2026-12-06T02:00:00Z",
          message: "申请看货",
          state: "ACCEPTED",
          reply: "已安排接待",
        },
      });
    }
    return Response.json({ data: { items: [], nextCursor: null } });
  });

  await act(async () => {
    dom.root.render(
      React.createElement(InquiriesPage, {
        quotes: [],
        products: SAMPLE_PRODUCTS,
        merchantId: "m_inq_1",
        access: makeAccess(["merchant.quote.reply"]),
        onQuoteChange: () => {},
        onNotify: () => {},
      }),
    );
    await new Promise((r) => setTimeout(r, 30));
  });

  const aptTab = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.includes("实地看货预约"),
  )[0];
  act(() => dom.reactProps(aptTab).onClick());

  const openBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "回复接待",
  )[0];
  act(() => dom.reactProps(openBtn).onClick({ stopPropagation: () => {} }));

  const textarea = dom.findAll((el) => el.tagName === "TEXTAREA")[0];
  act(() => dom.reactProps(textarea).onChange({ target: { value: "已安排接待" } }));

  const acceptBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "确认接待",
  )[0];
  const declineBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "婉拒改期",
  )[0];

  // Fire accept + decline in the same frame before React re-renders disabled
  act(() => {
    dom.reactProps(acceptBtn).onClick();
    dom.reactProps(declineBtn).onClick();
  });
  await act(async () => {
    replyDeferred.resolve();
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.equal(replyCount, 1, "same-frame accept+decline clicks must fire exactly 1 appointment.reply");
});

test("W2C-03-fix RED/GREEN: InquiryReplyDrawer synchronous re-entry guard blocks rapid double-click on 提交报价", async (t) => {
  const dom = createMiniDomEnv(t);
  t.mock.method(api, "isLive", () => false);

  const issueDeferred = createDeferred();
  let issueCalls = 0;
  t.mock.method(api, "issueQuote", async (quote) => {
    issueCalls += 1;
    await issueDeferred.promise;
    return { ...quote, status: "已报价", rawState: "ISSUED" };
  });

  act(() => {
    dom.root.render(
      React.createElement(InquiriesPage, {
        quotes: makeSampleQuotes(),
        products: SAMPLE_PRODUCTS,
        merchantId: "m_inq_1",
        access: makeAccess(["merchant.quote.reply"]),
        onQuoteChange: () => {},
        onNotify: () => {},
      }),
    );
  });

  const replyBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "去报价",
  )[0];
  act(() => dom.reactProps(replyBtn).onClick({ stopPropagation: () => {} }));

  const submitBtn = dom.findAll(
    (el) => el.tagName === "BUTTON" && el.textContent.trim() === "提交报价",
  )[0];
  act(() => {
    dom.reactProps(submitBtn).onClick();
    dom.reactProps(submitBtn).onClick();
  });
  await act(async () => {
    issueDeferred.resolve();
    await new Promise((r) => setTimeout(r, 30));
  });
  assert.equal(issueCalls, 1, "rapid double-click on 提交报价 must call api.issueQuote exactly once");
});
