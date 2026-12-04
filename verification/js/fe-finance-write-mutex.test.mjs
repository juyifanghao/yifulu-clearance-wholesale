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

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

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
  constructor(text, ownerDocument) {
    super(3, ownerDocument);
    this._data = String(text ?? "");
  }
  get nodeValue() { return this._data; }
  set nodeValue(v) { this._data = String(v ?? ""); }
  get data() { return this._data; }
  set data(v) { this._data = String(v ?? ""); }
  get textContent() { return this._data; }
  set textContent(v) { this._data = String(v ?? ""); }
}

class FakeComment extends FakeNode {
  constructor(text, ownerDocument) {
    super(8, ownerDocument);
    this.nodeValue = String(text ?? "");
    this.data = this.nodeValue;
  }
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

function findButtons(root, textSubstr) {
  return root.querySelectorAll("button").filter((btn) => btn.textContent.includes(textSubstr));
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
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "Node",
  "Element",
  "sessionStorage",
  "localStorage",
  "IS_REACT_ACT_ENVIRONMENT",
];

describe("FT-01-fix platform finance write sync mutex, unmount, and lookup epoch invariants", () => {
  let sharedServer;
  let sharedRunner;
  let sharedDoc;
  let sharedStorage;
  let savedGlobals;
  let originalEnvLive;
  let mods;

  before(async () => {
    originalEnvLive = process.env.VITE_LIVE_MODE;
    process.env.VITE_LIVE_MODE = "true";
    savedGlobals = globalKeys.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
    sharedStorage = new Map();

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
      navigator: { userAgent: "node-test", clipboard: { writeText: async () => {} } },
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
      getItem: (k) => sharedStorage.get(k) ?? null,
      setItem: (k, v) => sharedStorage.set(k, String(v)),
      removeItem: (k) => sharedStorage.delete(k),
      clear: () => sharedStorage.clear(),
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

    const [
      { api },
      { PaymentsSection },
      { BankVerificationDrawer },
      { BankClaimModal },
      { RefundsSection },
      { ReconcileStatementModal },
      { InvoicesSection },
    ] = await Promise.all([
      sharedRunner.import(srcPath("services/api.ts")),
      sharedRunner.import(srcPath("pages/finance/PaymentsSection.tsx")),
      sharedRunner.import(srcPath("pages/finance/payments/BankVerificationDrawer.tsx")),
      sharedRunner.import(srcPath("components/BankClaimModal.tsx")),
      sharedRunner.import(srcPath("pages/finance/RefundsSection.tsx")),
      sharedRunner.import(srcPath("pages/finance/ReconciliationSection.tsx")),
      sharedRunner.import(srcPath("pages/finance/InvoicesSection.tsx")),
    ]);

    mods = {
      api,
      PaymentsSection,
      BankVerificationDrawer,
      BankClaimModal,
      RefundsSection,
      ReconcileStatementModal,
      InvoicesSection,
    };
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

  function mountView(t, element) {
    sharedStorage.clear();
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
    act(() => root.render(element));
    return {
      container,
      rerender(nextEl) { act(() => root.render(nextEl)); },
      unmount,
    };
  }

  test("PaymentsSection: same-frame double submit on testConfirm, closeUnpaid, and reverseLate fires only 1 command each and suppresses post-unmount notifications", async (t) => {
    const testDef = createDeferred();
    const closeDef = createDeferred();
    const reverseDef = createDeferred();
    const calls = { testConfirm: 0, closeUnpaid: 0, reverseLate: 0 };

    t.mock.method(mods.api, "runCommand", async (cmd) => {
      if (cmd === "payment.testConfirm") {
        calls.testConfirm += 1;
        return testDef.promise;
      }
      if (cmd === "payment.closeUnpaid") {
        calls.closeUnpaid += 1;
        return closeDef.promise;
      }
      if (cmd === "payment.reverseLate") {
        calls.reverseLate += 1;
        return reverseDef.promise;
      }
      throw new Error(`unexpected command: ${cmd}`);
    });

    const notifications = [];
    const basePayments = [
      {
        id: "pay_test_1", version: 0, ownerId: "u_b1", merchantId: "m_1",
        orderId: "ord_test_1", channel: "TEST", payeeRef: "p1",
        amountCents: 10000, state: "PENDING", providerTradeNo: null, paidAt: null, refundedCents: 0,
      },
      {
        id: "pay_close_1", version: 0, ownerId: "u_b2", merchantId: "m_1",
        orderId: "ord_close_1", channel: "BANK", payeeRef: "p1",
        amountCents: 20000, state: "PENDING", providerTradeNo: null, paidAt: null, refundedCents: 0,
      },
      {
        id: "pay_late_1", version: 0, ownerId: "u_b3", merchantId: "m_1",
        orderId: "ord_late_1", channel: "BANK", payeeRef: "p1",
        amountCents: 30000, state: "SUCCEEDED", providerTradeNo: "BNK_1", paidAt: "2026-12-01T00:00:00Z", refundedCents: 0,
      },
    ];
    const orderStateById = new Map([
      ["ord_close_1", "CLOSING"],
      ["ord_late_1", "PAYMENT_EXCEPTION"],
    ]);

    const view = mountView(
      t,
      createElement(mods.PaymentsSection, {
        visiblePayments: basePayments,
        latestVoucherByPayment: new Map(),
        orderStateById,
        lateRefundByOrderId: new Map(),
        merchantNames: new Map([["m_1", "自营商家"]]),
        health: { status: "UP", liveMode: true, testPayments: true, bankTransfer: true, wechatPayments: false, wechatPaySimulator: false },
        canVerify: true,
        isMakerCheckerBlocked: () => false,
        onMutated: async () => {},
        onDemoPaymentConfirmed: () => {},
        onNotify: (msg) => notifications.push(msg),
      }),
    );

    // 1. payment.testConfirm same-frame double submit
    act(() => clickButton(findButtons(sharedDoc.body, "确认模拟入账")[0]));
    const form1 = sharedDoc.body.querySelectorAll("form")[0];
    assert.ok(form1, "testConfirm form must open");
    act(() => {
      submitForm(form1);
      submitForm(form1);
    });
    assert.equal(calls.testConfirm, 1, "payment.testConfirm must fire strictly once on same-frame double submit");
    testDef.resolve({});
    await flushUi();

    // 2. payment.closeUnpaid same-frame double submit
    act(() => clickButton(findButtons(sharedDoc.body, "关闭超时未付单")[0]));
    const form2 = sharedDoc.body.querySelectorAll("form")[0];
    assert.ok(form2, "closeUnpaid form must open");
    act(() => {
      submitForm(form2);
      submitForm(form2);
    });
    assert.equal(calls.closeUnpaid, 1, "payment.closeUnpaid must fire strictly once on same-frame double submit");
    closeDef.resolve({});
    await flushUi();

    // 3. payment.reverseLate same-frame double submit + unmount mid-flight suppresses stale notify
    act(() => clickButton(findButtons(sharedDoc.body, "退回逾期到账")[0]));
    const form3 = sharedDoc.body.querySelectorAll("form")[0];
    assert.ok(form3, "reverseLate form must open");
    act(() => {
      submitForm(form3);
      submitForm(form3);
    });
    assert.equal(calls.reverseLate, 1, "payment.reverseLate must fire strictly once on same-frame double submit");
    const countBeforeUnmount = notifications.length;
    view.unmount();
    reverseDef.resolve({});
    await flushUi();
    assert.equal(notifications.length, countBeforeUnmount, "unmounted PaymentsSection must NOT fire stale onNotify");
  });

  test("BankVerificationDrawer: same-frame double submit fires strictly 1 onSubmitVerify and unmount suppresses stale onClose", async (t) => {
    const def = createDeferred();
    let verifyCalls = 0;
    let closeCalls = 0;

    const target = {
      payment: {
        id: "pay_bnk_1", version: 0, ownerId: "u_b1", merchantId: "m_1",
        orderId: "ord_bnk_1", channel: "BANK", payeeRef: "acct_1",
        amountCents: 15000, state: "PENDING", providerTradeNo: null, paidAt: null, refundedCents: 0,
      },
      voucher: {
        id: "voc_1", version: 0, paymentId: "pay_bnk_1", orderId: "ord_bnk_1",
        ownerId: "u_b1", merchantId: "m_1", bankReference: "BNK_REF_001",
        amountCents: 15000, evidenceIds: [], state: "SUBMITTED", note: "",
      },
      initialDraft: {
        bankApprove: true,
        bankReference: "BNK_REF_001",
        bankAmountYuan: "150.00",
        bankReceivedAt: "2026-12-04T10:00",
        initialBankReceivedAt: "2026-12-04T10:00",
        bankNote: "",
      },
    };

    const view = mountView(
      t,
      createElement(mods.BankVerificationDrawer, {
        target,
        merchantNames: new Map([["m_1", "自营商家"]]),
        onClose: () => { closeCalls += 1; },
        onSubmitVerify: async () => {
          verifyCalls += 1;
          await def.promise;
        },
      }),
    );

    const form = sharedDoc.body.querySelectorAll("form")[0];
    assert.ok(form, "bank verify form must render");
    act(() => {
      submitForm(form);
      submitForm(form);
    });
    assert.equal(verifyCalls, 1, "BankVerificationDrawer must fire strictly 1 onSubmitVerify on same-frame double submit");

    view.unmount();
    def.resolve();
    await flushUi();
    assert.equal(closeCalls, 0, "unmounted BankVerificationDrawer must NOT invoke stale onClose");
  });

  test("BankClaimModal: same-frame double submit fires strictly 1 claim and stale lookupOrderInfo never overwrites newer orderId inputs", async (t) => {
    const lookup1 = createDeferred();
    const submitDef = createDeferred();
    let claimCalls = 0;

    t.mock.method(mods.api, "resource", async (_type, id) => {
      if (id === "ord_old_1") return lookup1.promise;
      return { totalCents: 20000, payeeRef: "acct_new_2" };
    });

    const view = mountView(
      t,
      createElement(mods.BankClaimModal, {
        open: true,
        preset: null,
        onClose: () => {},
        onSubmitClaim: async () => {
          claimCalls += 1;
          await submitDef.promise;
        },
      }),
    );

    const inputs = sharedDoc.body.querySelectorAll("input");
    const orderInput = inputs[0];
    const payeeInput = inputs[1];
    assert.ok(orderInput, "orderId input must exist");

    // 1. Start lookup for ord_old_1, then switch input to ord_new_2 before ord_old_1 returns
    act(() => changeInput(orderInput, "ord_old_1"));
    const lookupBtn = findButtons(sharedDoc.body, "订单")[0] ?? findButtons(sharedDoc.body, "读取")[0] ?? findButtons(sharedDoc.body, "带出")[0];
    assert.ok(lookupBtn, "lookup order button must exist");
    act(() => clickButton(lookupBtn));

    // User immediately edits orderId to ord_new_2 and enters their own payee/amount
    act(() => changeInput(orderInput, "ord_new_2"));
    if (payeeInput) act(() => changeInput(payeeInput, "acct_manual_2"));

    // Now stale ord_old_1 lookup resolves with completely different payeeRef and amount
    lookup1.resolve({ totalCents: 999900, payeeRef: "acct_STALE_OLD_1" });
    await flushUi();

    const allValues = sharedDoc.body.querySelectorAll("input").map((i) => i.value);
    assert.ok(
      !allValues.includes("acct_STALE_OLD_1") && !allValues.includes("9999.00"),
      `stale lookupOrderInfo must NEVER overwrite newer order inputs (got ${JSON.stringify(allValues)})`,
    );

    // 2. Fill valid claim fields and double-submit in the same frame
    // Inputs order in BankClaimModal: [0]=orderId, [1]=bankRef, [2]=payeeRef, [3]=amountYuan
    const allInputs = sharedDoc.body.querySelectorAll("input");
    act(() => {
      changeInput(allInputs[0], "ord_new_2");
      changeInput(allInputs[1], "BNK_20261204_01");
      changeInput(allInputs[2], "acct_manual_2");
      changeInput(allInputs[3], "200.00");
    });
    const form = sharedDoc.body.querySelectorAll("form")[0];
    assert.ok(form, "BankClaimModal form must exist");
    act(() => {
      submitForm(form);
      submitForm(form);
    });
    assert.equal(claimCalls, 1, "BankClaimModal must fire strictly 1 onSubmitClaim on same-frame double submit");

    view.unmount();
    submitDef.resolve();
    await flushUi();
  });

  test("RefundsSection: same-frame double submit on refund.confirm, resolveWechatAbnormalRefund, and refund.cancel fires strictly 1 command each", async (t) => {
    const confirmDef = createDeferred();
    const abnormalDef = createDeferred();
    const cancelDef = createDeferred();
    const calls = { confirm: 0, abnormal: 0, cancel: 0 };

    t.mock.method(mods.api, "runCommand", async (cmd) => {
      if (cmd === "refund.confirm") { calls.confirm += 1; return confirmDef.promise; }
      if (cmd === "refund.cancel") { calls.cancel += 1; return cancelDef.promise; }
      throw new Error(`unexpected command: ${cmd}`);
    });
    t.mock.method(mods.api, "resolveWechatAbnormalRefund", async () => {
      calls.abnormal += 1;
      return abnormalDef.promise;
    });

    const payments = [
      { id: "pay_b1", version: 0, ownerId: "u_b1", merchantId: "m_1", orderId: "ord_1", channel: "BANK", payeeRef: "p1", amountCents: 10000, state: "SUCCEEDED", paidAt: "2026-12-01T00:00:00Z", refundedCents: 0 },
      { id: "pay_w1", version: 0, ownerId: "u_b2", merchantId: "m_1", orderId: "ord_2", channel: "WECHAT", payeeRef: "p1", amountCents: 12000, state: "SUCCEEDED", paidAt: "2026-12-01T00:00:00Z", refundedCents: 0 },
    ];
    const refunds = [
      { id: "ref_bank_1", version: 0, ownerId: "u_b1", merchantId: "m_1", orderId: "ord_1", paymentId: "pay_b1", amountCents: 10000, state: "REQUESTED", providerRefundNo: null, confirmedAt: null, providerRefundedAt: null },
      { id: "ref_abn_1", version: 0, ownerId: "u_b2", merchantId: "m_1", orderId: "ord_2", paymentId: "pay_w1", amountCents: 12000, state: "ABNORMAL", providerRefundNo: "WX_ABN_1", confirmedAt: null, providerRefundedAt: null },
      { id: "ref_can_1", version: 0, ownerId: "u_b1", merchantId: "m_1", orderId: "ord_1", paymentId: "pay_b1", amountCents: 5000, state: "REQUESTED", providerRefundNo: null, confirmedAt: null, providerRefundedAt: null },
    ];

    const notifications = [];
    const view = mountView(
      t,
      createElement(mods.RefundsSection, {
        visibleRefunds: refunds,
        paymentById: new Map(payments.map((p) => [p.id, p])),
        merchantNames: new Map([["m_1", "自营商家"]]),
        health: { status: "UP", liveMode: true, testPayments: true, bankTransfer: true, wechatPayments: true, wechatPaySimulator: true },
        canVerify: true,
        currentUserId: "usr_fin_reviewer",
        isMakerCheckerBlocked: () => false,
        onMutated: async () => {},
        onDemoRefundConfirmed: () => {},
        onNotify: (msg) => notifications.push(msg),
      }),
    );

    // 1. refund.confirm double submit
    act(() => clickButton(findButtons(sharedDoc.body, "确认退款完成")[0]));
    const f1 = sharedDoc.body.querySelectorAll("form")[0];
    assert.ok(f1);
    act(() => {
      submitForm(f1);
      submitForm(f1);
    });
    assert.equal(calls.confirm, 1, "refund.confirm must fire strictly once on same-frame double submit");
    confirmDef.resolve({});
    await flushUi();

    // 2. resolveWechatAbnormalRefund double submit
    act(() => clickButton(findButtons(sharedDoc.body, "登记线下退款收口")[0]));
    const refInput = sharedDoc.body.querySelectorAll("input")[0];
    assert.ok(refInput);
    act(() => changeInput(refInput, "OFFLINE_BNK_001"));
    const f2 = sharedDoc.body.querySelectorAll("form")[0];
    assert.ok(f2);
    act(() => {
      submitForm(f2);
      submitForm(f2);
    });
    assert.equal(calls.abnormal, 1, "resolveWechatAbnormalRefund must fire strictly once on same-frame double submit");
    abnormalDef.resolve({});
    await flushUi();

    // 3. refund.cancel double submit + unmount suppression
    act(() => clickButton(findButtons(sharedDoc.body, "取消退款单")[0]));
    const reasonEl = sharedDoc.body.querySelectorAll("textarea")[0] ?? sharedDoc.body.querySelectorAll("input")[0];
    assert.ok(reasonEl);
    act(() => changeInput(reasonEl, "经核实买家已撤回申请"));
    const f3 = sharedDoc.body.querySelectorAll("form")[0];
    assert.ok(f3);
    act(() => {
      submitForm(f3);
      submitForm(f3);
    });
    assert.equal(calls.cancel, 1, "refund.cancel must fire strictly once on same-frame double submit");
    const countBeforeUnmount = notifications.length;
    view.unmount();
    cancelDef.resolve({});
    await flushUi();
    assert.equal(notifications.length, countBeforeUnmount, "unmounted RefundsSection must NOT notify after unmount");
  });

  test("ReconcileStatementModal: same-frame double submit fires strictly 1 finance.reconcile and unmount suppresses stale onClose/onNotify", async (t) => {
    const def = createDeferred();
    let reconcileCalls = 0;
    let closeCalls = 0;
    const notifications = [];

    t.mock.method(mods.api, "runCommand", async (cmd) => {
      assert.equal(cmd, "finance.reconcile");
      reconcileCalls += 1;
      return def.promise;
    });

    const view = mountView(
      t,
      createElement(mods.ReconcileStatementModal, {
        knownMerchantIds: ["m_1"],
        merchantNames: new Map([["m_1", "自营商家"]]),
        payments: [],
        refunds: [],
        onClose: () => { closeCalls += 1; },
        onCompleted: async () => {},
        onNotify: (msg) => notifications.push(msg),
      }),
    );

    const form = sharedDoc.body.querySelectorAll("form")[0];
    assert.ok(form);
    act(() => {
      submitForm(form);
      submitForm(form);
    });
    assert.equal(reconcileCalls, 1, "finance.reconcile must fire strictly once on same-frame double submit");

    view.unmount();
    def.resolve({ mismatches: [], comparedRows: 0 });
    await flushUi();
    assert.equal(closeCalls, 0, "unmounted ReconcileStatementModal must NOT call stale onClose");
    assert.equal(notifications.length, 0, "unmounted ReconcileStatementModal must NOT call stale onNotify");
  });

  test("InvoicesSection: same-frame double submit fires strictly 1 command and unmounting mid-uploadEvidence aborts subsequent invoice.issue", async (t) => {
    const rejectDef = createDeferred();
    const uploadDef = createDeferred();
    const calls = { reject: 0, issue: 0, upload: 0 };

    t.mock.method(mods.api, "runCommand", async (cmd) => {
      if (cmd === "invoice.reject") { calls.reject += 1; return rejectDef.promise; }
      if (cmd === "invoice.issue") { calls.issue += 1; return {}; }
      throw new Error(`unexpected command: ${cmd}`);
    });
    t.mock.method(mods.api, "uploadEvidence", async () => {
      calls.upload += 1;
      return uploadDef.promise;
    });

    const invoices = [
      {
        id: "inv_1", version: 0, orderId: "ord_inv_1", ownerId: "u_b1", merchantId: "m_1",
        invoiceType: "VAT_NORMAL", title: "测试采购有限公司", taxId: "91310000123456789X",
        amountCents: 20000, state: "REQUESTED", createdAt: "2026-12-01T00:00:00Z",
      },
    ];

    // 1. Same-frame double submit on invoice.reject
    const view1 = mountView(
      t,
      createElement(mods.InvoicesSection, {
        visibleInvoices: invoices,
        merchantNames: new Map([["m_1", "自营商家"]]),
        canReadPayments: true,
        canVerify: true,
        isMakerCheckerBlocked: () => false,
        onMutated: async () => {},
        onNotify: () => {},
      }),
    );
    const rejectBtn = sharedDoc.body.querySelectorAll("button").find((b) => b.textContent.trim() === "驳回");
    assert.ok(rejectBtn, "invoice row reject button must exist");
    act(() => clickButton(rejectBtn));
    const reasonArea = sharedDoc.body.querySelectorAll("textarea")[0];
    assert.ok(reasonArea);
    act(() => changeInput(reasonArea, "税号位数有误"));
    const formReject = sharedDoc.body.querySelectorAll("form")[0];
    assert.ok(formReject);
    act(() => {
      submitForm(formReject);
      submitForm(formReject);
    });
    assert.equal(calls.reject, 1, "invoice.reject must fire strictly once on same-frame double submit");
    rejectDef.resolve({});
    await flushUi();
    view1.unmount();

    // 2. Unmount mid-uploadEvidence MUST NOT proceed to issue invoice.issue
    const view2 = mountView(
      t,
      createElement(mods.InvoicesSection, {
        visibleInvoices: invoices,
        merchantNames: new Map([["m_1", "自营商家"]]),
        canReadPayments: true,
        canVerify: true,
        isMakerCheckerBlocked: () => false,
        onMutated: async () => {},
        onNotify: () => {},
      }),
    );
    act(() => clickButton(findButtons(sharedDoc.body, "上传开票")[0]));
    const noInput = sharedDoc.body.querySelectorAll("input").find((i) => (i.type || i.getAttribute("type") || "text") !== "file");
    const fileInput = sharedDoc.body.querySelectorAll("input").find((i) => (i.type || i.getAttribute("type")) === "file");
    assert.ok(noInput && fileInput, "invoice issue inputs must exist");
    act(() => {
      changeInput(noInput, "24312000000012345678");
      changeInput(fileInput, "invoice.pdf", { files: [{ name: "invoice.pdf", size: 1024, type: "application/pdf" }] });
    });
    const formIssue = sharedDoc.body.querySelectorAll("form")[0];
    assert.ok(formIssue);
    act(() => {
      submitForm(formIssue);
      submitForm(formIssue);
    });
    assert.equal(calls.upload, 1, "uploadEvidence must fire strictly once on same-frame double submit");
    view2.unmount();
    uploadDef.resolve({ id: "ev_inv_pdf_1" });
    await flushUi();
    assert.equal(calls.issue, 0, "unmounting during uploadEvidence must NEVER fire subsequent invoice.issue command");
  });
});
