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

const webRoot = fileURLToPath(
  new URL("../../clients/admin-web", import.meta.url),
);
const srcRoot = fileURLToPath(
  new URL("../../clients/admin-web/src/", import.meta.url),
).replaceAll("\\", "/");

async function loadClearanceDrawerModules() {
  const entry = "virtual:clearance-drawers-test";
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => null },
  });
  try {
    return (
      await runnerImport(entry, {
        root: webRoot,
        configFile: false,
        plugins: [
          {
            name: "clearance-drawers-test-entry",
            resolveId(id) {
              if (id === entry) return "\0" + entry;
            },
            load(id) {
              if (id === "\0" + entry) {
                return [
                  `export { api } from "/@fs/${srcRoot}services/api.ts";`,
                  `export { ClearanceCreateDrawer } from "/@fs/${srcRoot}pages/merchant/clearance/ClearanceCreateDrawer.tsx";`,
                  `export { ClearanceReviseDrawer } from "/@fs/${srcRoot}pages/merchant/clearance/ClearanceReviseDrawer.tsx";`,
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

const { api, ClearanceCreateDrawer, ClearanceReviseDrawer } =
  await loadClearanceDrawerModules();

const BASE_CATEGORIES = [
  { code: "EQUIPMENT", name: "商用设备", scenes: ["CLEARANCE"] },
  { code: "DISPLAY", name: "展示陈列", scenes: ["CLEARANCE"] },
  { code: "GENERAL", name: "日用百货", scenes: ["WHOLESALE", "CLEARANCE"] },
];

const BASE_SUPPLIERS = [
  {
    id: "sup_disabled",
    version: 1,
    merchantId: "m_cl_1",
    name: "停用厂家",
    state: "DISABLED",
    memberUserIds: [],
  },
  {
    id: "sup_active",
    version: 1,
    merchantId: "m_cl_1",
    name: "佛山制冷直发厂",
    state: "ACTIVE",
    memberUserIds: [],
  },
];

function makeLot(overrides = {}) {
  return {
    lotId: "lot_100",
    listingId: "lst_100",
    stockId: "stk_100",
    merchantId: "m_cl_1",
    title: "门店撤场立式双门商用冷柜 500L",
    category: "EQUIPMENT",
    saleMode: "PIECE",
    assets: [
      {
        assetRef: "ITEM-1-ABC",
        name: "立式双门冷柜 500L",
        quantity: 6,
        unit: "台",
      },
    ],
    unitOrLotPriceCents: 185000,
    negotiable: true,
    disclosure: {
      condition: "DISPLAY_SAMPLE",
      defects: "门店展示 3 个月，运行正常",
      manufactureYear: 2024,
      publicLocation: "佛山南海仓",
      images: ["ev_img_1"],
      handoverTerms: "支持现场验机或物流发运",
      afterSalesTerms: "按披露现状交接",
      policyVersion: "vNext-D-2026",
      ownershipDeclaration: "商家承诺对处置物品享有合法完整处分权，无权属争议",
    },
    deliveryMethods: ["SHIP", "PICKUP"],
    deliveryFeeCents: 8000,
    expiresAt: new Date(Date.now() + 10 * 86400_000).toISOString(),
    fulfillmentMode: "COMPANY_WAREHOUSE",
    supplierId: "",
    supplierSkuCode: "",
    supplierCostCents: null,
    lotVersion: 3,
    listingState: "PUBLISHED",
    listingVersion: 2,
    reviewReason: "",
    publishedAt: "2026-10-01T00:00:00Z",
    hasInventory: true,
    onHand: 6,
    reserved: 0,
    sold: 2,
    refundRestockQuota: 2,
    frozenLegacyRestockQuota: 1,
    inventoryVersion: 4,
    imageUrl: "https://example.test/lot_100.jpg",
    ...overrides,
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
    constructor(
      tagName,
      ownerDocument,
      namespaceURI = "http://www.w3.org/1999/xhtml",
    ) {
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
      this.readOnly = false;
      this.files = null;
      this.className = "";
    }
    get type() {
      return this.attributes.get("type") ?? "";
    }
    set type(val) {
      this.attributes.set("type", String(val));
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
      if (name === "readonly") this.readOnly = true;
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
      if (name === "readonly") this.readOnly = false;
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
  Object.defineProperty(globalThis, "HTMLElement", {
    configurable: true,
    value: MiniElement,
  });
  Object.defineProperty(globalThis, "Node", { configurable: true, value: MiniNode });
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: { getItem: () => null, setItem() {}, removeItem() {} },
  });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  t.after(() => {
    for (const [k, desc] of savedGlobals) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  });

  function findAll(root, pred, out = []) {
    if (pred(root)) out.push(root);
    for (const c of root.childNodes || []) findAll(c, pred, out);
    return out;
  }
  function getReactProps(node) {
    const key = Object.keys(node).find((k) => k.startsWith("__reactProps$"));
    return key ? node[key] : null;
  }
  function click(el) {
    const props = getReactProps(el);
    assert.ok(props?.onClick, `Expected onClick on <${el.tagName}> "${el.textContent}"`);
    return props.onClick({
      target: el,
      currentTarget: el,
      preventDefault() {},
      stopPropagation() {},
    });
  }
  function changeValue(el, nextValue) {
    const props = getReactProps(el);
    assert.ok(props?.onChange, `Expected onChange on <${el.tagName}>`);
    el.value = nextValue;
    return props.onChange({
      target: el,
      currentTarget: el,
      preventDefault() {},
      stopPropagation() {},
    });
  }
  function toggleChecked(el, nextChecked) {
    const props = getReactProps(el);
    assert.ok(props?.onChange, `Expected onChange on checkbox/radio`);
    el.checked = nextChecked;
    return props.onChange({
      target: el,
      currentTarget: el,
      preventDefault() {},
      stopPropagation() {},
    });
  }
  function uploadFiles(el, files) {
    const props = getReactProps(el);
    assert.ok(props?.onChange, `Expected onChange on file input`);
    el.files = files;
    return props.onChange({
      target: el,
      currentTarget: el,
      preventDefault() {},
      stopPropagation() {},
    });
  }
  async function flush(turns = 8) {
    for (let i = 0; i < turns; i += 1) {
      await Promise.resolve();
    }
  }
  return {
    container,
    findAll,
    click,
    changeValue,
    toggleChecked,
    uploadFiles,
    flush,
  };
}

function patchApiAndUrls(t, overrides = {}) {
  const prevIsLive = api.isLive;
  const prevRunCommand = api.runCommand;
  const prevUploadEvidence = api.uploadEvidence;
  const prevCacheEvidenceUrl = api.cacheEvidenceUrl;
  const prevGetCachedEvidenceUrl = api.getCachedEvidenceUrl;
  const prevPublicMediaUrl = api.publicMediaUrl;
  const prevCreate = URL.createObjectURL;
  const prevRevoke = URL.revokeObjectURL;

  const createdUrls = [];
  const revokedUrls = [];
  const cachedUrls = new Map();
  let urlSeq = 0;

  api.isLive = overrides.isLive ?? (() => true);
  api.runCommand = overrides.runCommand ?? (async () => ({}));
  api.uploadEvidence =
    overrides.uploadEvidence ?? (async (file) => ({ id: `ev_${file.name}` }));
  api.cacheEvidenceUrl =
    overrides.cacheEvidenceUrl ??
    ((id, url) => {
      cachedUrls.set(id, url);
    });
  api.getCachedEvidenceUrl =
    overrides.getCachedEvidenceUrl ?? ((id) => cachedUrls.get(id));
  api.publicMediaUrl =
    overrides.publicMediaUrl ?? ((lid, eid) => `https://media.test/${lid}/${eid}`);
  URL.createObjectURL = () => {
    urlSeq += 1;
    const url = `blob:clearance-test-${urlSeq}`;
    createdUrls.push(url);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    revokedUrls.push(url);
  };

  t.after(() => {
    api.isLive = prevIsLive;
    api.runCommand = prevRunCommand;
    api.uploadEvidence = prevUploadEvidence;
    api.cacheEvidenceUrl = prevCacheEvidenceUrl;
    api.getCachedEvidenceUrl = prevGetCachedEvidenceUrl;
    api.publicMediaUrl = prevPublicMediaUrl;
    URL.createObjectURL = prevCreate;
    URL.revokeObjectURL = prevRevoke;
  });

  return { createdUrls, revokedUrls, cachedUrls };
}

test("ClearanceCreateDrawer SSR filters approved categories and reflects PIECE defaults and canCreate gate", () => {
  const html = renderToStaticMarkup(
    React.createElement(ClearanceCreateDrawer, {
      merchantId: "m_cl_1",
      categoryOptions: BASE_CATEGORIES,
      approvedCategories: ["DISPLAY"],
      suppliers: BASE_SUPPLIERS,
      canCreate: true,
      onClose: () => {},
      onCreated: () => {},
    }),
  );
  assert.ok(html.includes("发布清仓批次"));
  assert.ok(html.includes("按件销售（同款逐件购买）"));
  assert.ok(html.includes("整批打包（一单打包买断）"));
  assert.ok(html.includes("单件清仓价（元）"));
  assert.ok(html.includes("展示陈列"));
  assert.ok(!html.includes("日用百货"));
  assert.ok(html.includes("确认发布清仓批次"));

  const deniedHtml = renderToStaticMarkup(
    React.createElement(ClearanceCreateDrawer, {
      merchantId: "m_cl_1",
      categoryOptions: BASE_CATEGORIES,
      approvedCategories: [],
      suppliers: BASE_SUPPLIERS,
      canCreate: false,
      onClose: () => {},
      onCreated: () => {},
    }),
  );
  assert.ok(deniedHtml.includes("商用设备"));
  assert.ok(deniedHtml.includes("日用百货"));
  assert.match(deniedHtml, /<button[^>]*disabled=""[^>]*>确认发布清仓批次<\/button>/);
});

test("ClearanceCreateDrawer mounted validates fields, locks dropship SHIP-only, and submits PIECE & TAKE_ALL payloads", async (t) => {
  const dom = createMiniDomEnv(t);
  const commands = [];
  patchApiAndUrls(t, {
    runCommand: async (name, payload) => {
      commands.push({ name, payload });
      return { id: "lot_created_1" };
    },
  });

  let createdCount = 0;
  const root = createRoot(dom.container);
  try {
    await act(async () => {
      root.render(
        React.createElement(ClearanceCreateDrawer, {
          merchantId: "m_cl_1",
          categoryOptions: BASE_CATEGORIES,
          approvedCategories: ["EQUIPMENT", "DISPLAY"],
          suppliers: BASE_SUPPLIERS,
          canCreate: true,
          onClose: () => {},
          onCreated: async () => {
            createdCount += 1;
          },
        }),
      );
      await dom.flush();
    });

    const findBtn = (text) =>
      dom.findAll(
        dom.container,
        (n) => n.tagName === "BUTTON" && n.textContent.trim() === text,
      )[0];
    const findByAria = (label) =>
      dom.findAll(
        dom.container,
        (n) => n.getAttribute?.("aria-label") === label,
      )[0];

    // Missing title blocked before command dispatch
    await act(async () => {
      await dom.click(findBtn("确认发布清仓批次"));
      await dom.flush();
    });
    assert.equal(commands.length, 0);
    assert.ok(dom.container.textContent.includes("请填写清仓批次标题"));

    // Fill title, upload 1 image, switch to SUPPLIER_DROPSHIP and submit PIECE
    await act(async () => {
      dom.changeValue(findByAria("清仓批次标题"), "全新商用立式冷柜清仓");
      dom.changeValue(findByAria("清仓价格"), "1280.50");
      dom.changeValue(findByAria("清仓初始库存"), "5");
      dom.changeValue(findByAria("清仓运费"), "30");
      const fileInput = findByAria("上传商品实拍图片");
      await dom.uploadFiles(fileInput, [
        new File([new Uint8Array(16).fill(0xff)], "freezer.jpg", {
          type: "image/jpeg",
        }),
      ]);
      await dom.flush();
    });

    const dropshipBtn = findBtn("厂家一件代发");
    assert.ok(dropshipBtn, "Expected SUPPLIER_DROPSHIP button");
    await act(async () => {
      dom.click(dropshipBtn);
      await dom.flush();
    });
    const pickupCheckbox = dom.findAll(
      dom.container,
      (n) =>
        n.tagName === "INPUT" &&
        n.getAttribute("type") === "checkbox" &&
        n.parentNode?.textContent.includes("到店自提"),
    )[0];
    assert.equal(pickupCheckbox.disabled, true);

    await act(async () => {
      await dom.click(findBtn("确认发布清仓批次"));
      await dom.flush();
    });
    assert.equal(commands.length, 1);
    assert.equal(commands[0].name, "clearance.create");
    assert.equal(commands[0].payload.saleMode, "PIECE");
    assert.equal(commands[0].payload.title, "全新商用立式冷柜清仓");
    assert.equal(commands[0].payload.priceCents, 128050);
    assert.equal(commands[0].payload.deliveryFeeCents, 3000);
    assert.deepEqual(commands[0].payload.deliveryMethods, ["SHIP"]);
    assert.equal(commands[0].payload.fulfillmentMode, "SUPPLIER_DROPSHIP");
    assert.equal(commands[0].payload.supplierId, "sup_active");
    assert.equal(commands[0].payload.assets.length, 1);
    assert.equal(commands[0].payload.assets[0].quantity, 5);
    assert.deepEqual(commands[0].payload.disclosure.images, ["ev_freezer.jpg"]);
    assert.equal(createdCount, 1);

    // Switch to TAKE_ALL, fill 2 bundle rows, submit
    const takeAllRadio = dom.findAll(
      dom.container,
      (n) =>
        n.tagName === "INPUT" &&
        n.getAttribute("type") === "radio" &&
        n.parentNode?.textContent.includes("整批打包"),
    )[0];
    await act(async () => {
      dom.toggleChecked(takeAllRadio, true);
      await dom.flush();
    });
    await act(async () => {
      dom.changeValue(findByAria("资产行1名称"), "双门冷柜");
      dom.changeValue(findByAria("资产行1数量"), "2");
      dom.changeValue(findByAria("资产行2名称"), "不锈钢货架");
      dom.changeValue(findByAria("资产行2数量"), "8");
      await dom.flush();
    });
    await act(async () => {
      await dom.click(findBtn("确认发布清仓批次"));
      await dom.flush();
    });
    assert.equal(commands.length, 2);
    assert.equal(commands[1].payload.saleMode, "TAKE_ALL");
    assert.equal(commands[1].payload.assets.length, 2);
    assert.equal(commands[1].payload.assets[0].name, "双门冷柜");
    assert.equal(commands[1].payload.assets[1].quantity, 8);
    assert.equal(createdCount, 2);
  } finally {
    await act(async () => {
      root.unmount();
    });
  }
});

test("ClearanceReviseDrawer SSR respects inventory permission, reserved/sold locks, and resubmit actions", () => {
  const pubHtml = renderToStaticMarkup(
    React.createElement(ClearanceReviseDrawer, {
      lot: makeLot(),
      suppliers: BASE_SUPPLIERS,
      canEdit: true,
      canReadInventory: true,
      onClose: () => {},
      onResubmit: async () => {},
      onRestock: async () => {},
      onRevised: async () => {},
    }),
  );
  assert.ok(pubHtml.includes("编辑清仓批次"));
  assert.ok(pubHtml.includes("待运营逐件核实的旧额度 1"));
  assert.ok(pubHtml.includes("退款可返仓额度 2"));
  assert.ok(pubHtml.includes("确认实物返仓"));
  assert.ok(pubHtml.includes("保存修改将自动下架并重新送审"));
  assert.ok(pubHtml.includes("下架并保存修改"));

  const noInvHtml = renderToStaticMarkup(
    React.createElement(ClearanceReviseDrawer, {
      lot: makeLot(),
      suppliers: BASE_SUPPLIERS,
      canEdit: true,
      canReadInventory: false,
      onClose: () => {},
      onResubmit: async () => {},
      onRestock: async () => {},
      onRevised: async () => {},
    }),
  );
  assert.ok(noInvHtml.includes("当前岗位无库存查看权限，库存数量不予展示。"));
  assert.ok(!noInvHtml.includes("确认实物返仓"));

  const reservedHtml = renderToStaticMarkup(
    React.createElement(ClearanceReviseDrawer, {
      lot: makeLot({ reserved: 2 }),
      suppliers: BASE_SUPPLIERS,
      canEdit: true,
      canReadInventory: true,
      onClose: () => {},
      onResubmit: async () => {},
      onRevised: async () => {},
    }),
  );
  assert.ok(
    reservedHtml.includes("当前存在未发完订单锁定库存，暂不可修改批次内容"),
  );
  assert.ok(!reservedHtml.includes("下架并保存修改"));

  const suspendedHtml = renderToStaticMarkup(
    React.createElement(ClearanceReviseDrawer, {
      lot: makeLot({ listingState: "SUSPENDED" }),
      suppliers: BASE_SUPPLIERS,
      canEdit: true,
      canReadInventory: true,
      onClose: () => {},
      onResubmit: async () => {},
      onRevised: async () => {},
    }),
  );
  assert.ok(suspendedHtml.includes("直接重新提审"));
  assert.ok(suspendedHtml.includes("保存修订并重新送审"));
});

test("ClearanceReviseDrawer mounted auto-suspends PUBLISHED lot before clearance.revise and invokes onRestock", async (t) => {
  const dom = createMiniDomEnv(t);
  const commands = [];
  patchApiAndUrls(t, {
    runCommand: async (name, payload) => {
      commands.push({ name, payload });
      return {};
    },
  });

  const restockCalls = [];
  const revisedFlags = [];
  const root = createRoot(dom.container);
  try {
    await act(async () => {
      root.render(
        React.createElement(ClearanceReviseDrawer, {
          lot: makeLot(),
          suppliers: BASE_SUPPLIERS,
          canEdit: true,
          canReadInventory: true,
          onClose: () => {},
          onResubmit: async () => {},
          onRestock: async (qty, reason) => {
            restockCalls.push({ qty, reason });
          },
          onRevised: async (autoSuspended) => {
            revisedFlags.push(autoSuspended);
          },
        }),
      );
      await dom.flush();
    });

    const findBtn = (text) =>
      dom.findAll(
        dom.container,
        (n) => n.tagName === "BUTTON" && n.textContent.trim() === text,
      )[0];

    // Trigger restock first
    const restockReasonInput = dom.findAll(
      dom.container,
      (n) =>
        n.tagName === "INPUT" &&
        n.parentNode?.textContent.includes("返仓原因"),
    )[0];
    await act(async () => {
      dom.changeValue(restockReasonInput, "  买家退货核验完好  ");
      await dom.flush();
    });
    await act(async () => {
      await dom.click(findBtn("确认实物返仓"));
      await dom.flush();
    });
    assert.deepEqual(restockCalls, [{ qty: 1, reason: "买家退货核验完好" }]);

    // Submit revise on PUBLISHED lot -> suspend first, then revise
    await act(async () => {
      await dom.click(findBtn("下架并保存修改"));
      await dom.flush();
    });
    assert.deepEqual(
      commands.map((c) => c.name),
      ["listing.suspend", "clearance.revise"],
    );
    assert.equal(commands[0].payload.listingId, "lst_100");
    assert.equal(commands[1].payload.lotId, "lot_100");
    assert.equal(commands[1].payload.expectedVersion, 3);
    assert.equal(commands[1].payload.priceCents, 185000);
    assert.equal(commands[1].payload.deliveryFeeCents, 8000);
    assert.deepEqual(revisedFlags, [true]);
  } finally {
    await act(async () => {
      root.unmount();
    });
  }
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("FT-07a-fix: ClearanceCreateDrawer revokes owned blob URLs on remove/unmount and aborts mid-upload on unmount", async (t) => {
  const dom = createMiniDomEnv(t);
  const { createdUrls, revokedUrls } = patchApiAndUrls(t);

  const root = createRoot(dom.container);
  await act(async () => {
    root.render(
      React.createElement(ClearanceCreateDrawer, {
        merchantId: "m_cl_1",
        categoryOptions: BASE_CATEGORIES,
        approvedCategories: ["EQUIPMENT"],
        suppliers: BASE_SUPPLIERS,
        canCreate: true,
        onClose: () => {},
        onCreated: () => {},
      }),
    );
    await dom.flush();
  });

  const fileInput = dom.findAll(
    dom.container,
    (n) => n.getAttribute?.("aria-label") === "上传商品实拍图片",
  )[0];
  await act(async () => {
    await dom.uploadFiles(fileInput, [
      new File([new Uint8Array(16).fill(1)], "a.jpg", { type: "image/jpeg" }),
      new File([new Uint8Array(16).fill(2)], "b.jpg", { type: "image/jpeg" }),
    ]);
    await dom.flush();
  });
  assert.equal(createdUrls.length, 2);

  const removeFirst = dom.findAll(
    dom.container,
    (n) => n.getAttribute?.("aria-label") === "移除第1张图片",
  )[0];
  await act(async () => {
    dom.click(removeFirst);
    await dom.flush();
  });
  assert.deepEqual(revokedUrls, [createdUrls[0]]);

  await act(async () => {
    root.unmount();
    await dom.flush();
  });
  assert.deepEqual(revokedUrls, [createdUrls[0], createdUrls[1]]);

  // Multi-file upload aborted mid-flight on unmount
  const firstUpload = deferred();
  const uploadedNames = [];
  const env2 = patchApiAndUrls(t, {
    uploadEvidence: async (file) => {
      uploadedNames.push(file.name);
      if (file.name === "c.jpg") return firstUpload.promise;
      return { id: `ev_${file.name}` };
    },
  });
  const root2 = createRoot(dom.container);
  await act(async () => {
    root2.render(
      React.createElement(ClearanceCreateDrawer, {
        merchantId: "m_cl_1",
        categoryOptions: BASE_CATEGORIES,
        approvedCategories: ["EQUIPMENT"],
        suppliers: BASE_SUPPLIERS,
        canCreate: true,
        onClose: () => {},
        onCreated: () => {},
      }),
    );
    await dom.flush();
  });
  const fileInput2 = dom.findAll(
    dom.container,
    (n) => n.getAttribute?.("aria-label") === "上传商品实拍图片",
  )[0];
  let uploadPromise;
  await act(async () => {
    uploadPromise = dom.uploadFiles(fileInput2, [
      new File([new Uint8Array(16).fill(3)], "c.jpg", { type: "image/jpeg" }),
      new File([new Uint8Array(16).fill(4)], "d.jpg", { type: "image/jpeg" }),
    ]);
    await dom.flush();
  });
  await act(async () => {
    root2.unmount();
    await dom.flush();
  });
  await act(async () => {
    firstUpload.resolve({ id: "ev_c.jpg" });
    await uploadPromise;
    await dom.flush();
  });
  assert.deepEqual(uploadedNames, ["c.jpg"]);
  assert.equal(env2.createdUrls.length, env2.revokedUrls.length);
});

test("FT-07a-fix: ClearanceCreateDrawer blocks same-frame double submit, hands off blobs on save, and suppresses onCreated after unmount", async (t) => {
  const dom = createMiniDomEnv(t);
  const firstSubmit = deferred();
  const commands = [];
  const { createdUrls, revokedUrls, cachedUrls } = patchApiAndUrls(t, {
    runCommand: async (name, payload) => {
      commands.push({ name, payload });
      return firstSubmit.promise;
    },
  });

  let createdCalls = 0;
  const root = createRoot(dom.container);
  await act(async () => {
    root.render(
      React.createElement(ClearanceCreateDrawer, {
        merchantId: "m_cl_1",
        categoryOptions: BASE_CATEGORIES,
        approvedCategories: ["EQUIPMENT"],
        suppliers: BASE_SUPPLIERS,
        canCreate: true,
        onClose: () => {},
        onCreated: async () => {
          createdCalls += 1;
        },
      }),
    );
    await dom.flush();
  });

  const findBtn = (text) =>
    dom.findAll(
      dom.container,
      (n) => n.tagName === "BUTTON" && n.textContent.trim() === text,
    )[0];
  const findByAria = (label) =>
    dom.findAll(
      dom.container,
      (n) => n.getAttribute?.("aria-label") === label,
    )[0];

  await act(async () => {
    dom.changeValue(findByAria("清仓批次标题"), "双击互斥测试批次");
    await dom.uploadFiles(findByAria("上传商品实拍图片"), [
      new File([new Uint8Array(16).fill(5)], "save.jpg", { type: "image/jpeg" }),
    ]);
    await dom.flush();
  });

  // Same-frame double click -> strictly 1 clearance.create
  const submitBtn = findBtn("确认发布清仓批次");
  await act(async () => {
    dom.click(submitBtn);
    dom.click(submitBtn);
    await dom.flush();
  });
  assert.equal(commands.length, 1);

  await act(async () => {
    firstSubmit.resolve({ id: "lot_ok" });
    await dom.flush();
  });
  assert.equal(createdCalls, 1);
  assert.equal(cachedUrls.get("ev_save.jpg"), createdUrls[0]);

  await act(async () => {
    root.unmount();
    await dom.flush();
  });
  // Handed-off blob URL must NOT be revoked on post-success unmount
  assert.deepEqual(revokedUrls, []);

  // Second mount: unmount while clearance.create is in flight -> suppress onCreated & revoke blob
  const inflightCreate = deferred();
  let createdCalls2 = 0;
  const env2 = patchApiAndUrls(t, {
    runCommand: async () => inflightCreate.promise,
  });
  const root2 = createRoot(dom.container);
  await act(async () => {
    root2.render(
      React.createElement(ClearanceCreateDrawer, {
        merchantId: "m_cl_1",
        categoryOptions: BASE_CATEGORIES,
        approvedCategories: ["EQUIPMENT"],
        suppliers: BASE_SUPPLIERS,
        canCreate: true,
        onClose: () => {},
        onCreated: async () => {
          createdCalls2 += 1;
        },
      }),
    );
    await dom.flush();
  });
  await act(async () => {
    dom.changeValue(findByAria("清仓批次标题"), "卸载拦截测试");
    await dom.uploadFiles(findByAria("上传商品实拍图片"), [
      new File([new Uint8Array(16).fill(6)], "unmount.jpg", {
        type: "image/jpeg",
      }),
    ]);
    await dom.flush();
  });
  await act(async () => {
    dom.click(findBtn("确认发布清仓批次"));
    await dom.flush();
  });
  await act(async () => {
    root2.unmount();
    await dom.flush();
  });
  await act(async () => {
    inflightCreate.resolve({ id: "lot_late" });
    await dom.flush();
  });
  assert.equal(createdCalls2, 0);
  assert.deepEqual(env2.revokedUrls, [env2.createdUrls[0]]);
});

test("FT-07a-fix: ClearanceReviseDrawer blocks same-frame double submit/restock/resubmit and revokes removed blobs", async (t) => {
  const dom = createMiniDomEnv(t);
  const reviseGate = deferred();
  const restockGate = deferred();
  const resubmitGate = deferred();
  const commands = [];
  const { createdUrls, revokedUrls } = patchApiAndUrls(t, {
    runCommand: async (name, payload) => {
      commands.push({ name, payload });
      return reviseGate.promise;
    },
  });

  let restockCount = 0;
  let resubmitCount = 0;
  const root = createRoot(dom.container);
  try {
    await act(async () => {
      root.render(
        React.createElement(ClearanceReviseDrawer, {
          lot: makeLot({ listingState: "SUSPENDED" }),
          suppliers: BASE_SUPPLIERS,
          canEdit: true,
          canReadInventory: true,
          onClose: () => {},
          onResubmit: async () => {
            resubmitCount += 1;
            await resubmitGate.promise;
          },
          onRestock: async () => {
            restockCount += 1;
            await restockGate.promise;
          },
          onRevised: async () => {},
        }),
      );
      await dom.flush();
    });

    const findBtn = (text) =>
      dom.findAll(
        dom.container,
        (n) => n.tagName === "BUTTON" && n.textContent.trim() === text,
      )[0];
    const findByAria = (label) =>
      dom.findAll(
        dom.container,
        (n) => n.getAttribute?.("aria-label") === label,
      )[0];

    // Upload then remove local image -> immediate revoke
    await act(async () => {
      await dom.uploadFiles(findByAria("上传商品实拍图片"), [
        new File([new Uint8Array(16).fill(7)], "rev.jpg", { type: "image/jpeg" }),
      ]);
      await dom.flush();
    });
    assert.equal(createdUrls.length, 1);
    await act(async () => {
      dom.click(findByAria("移除第2张图片"));
      await dom.flush();
    });
    assert.deepEqual(revokedUrls, [createdUrls[0]]);

    // Same-frame double click on restock -> 1 call
    const reasonInput = dom.findAll(
      dom.container,
      (n) => n.tagName === "INPUT" && n.parentNode?.textContent.includes("返仓原因"),
    )[0];
    await act(async () => {
      dom.changeValue(reasonInput, "核验无损");
      await dom.flush();
    });
    const restockBtn = findBtn("确认实物返仓");
    await act(async () => {
      dom.click(restockBtn);
      dom.click(restockBtn);
      await dom.flush();
    });
    assert.equal(restockCount, 1);
    await act(async () => {
      restockGate.resolve();
      await dom.flush();
    });

    // Same-frame double click on resubmit -> 1 call
    const resubmitBtn = findBtn("直接重新提审");
    await act(async () => {
      dom.click(resubmitBtn);
      dom.click(resubmitBtn);
      await dom.flush();
    });
    assert.equal(resubmitCount, 1);
    await act(async () => {
      resubmitGate.resolve();
      await dom.flush();
    });

    // Same-frame double click on revise -> 1 clearance.revise
    const saveBtn = findBtn("保存修订并重新送审");
    await act(async () => {
      dom.click(saveBtn);
      dom.click(saveBtn);
      await dom.flush();
    });
    assert.equal(commands.length, 1);
    await act(async () => {
      reviseGate.resolve({});
      await dom.flush();
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
  }
});

test("FT-07a-fix: ClearanceReviseDrawer unmounting mid-suspend aborts clearance.revise, suppresses onRevised, and revokes local blobs", async (t) => {
  const dom = createMiniDomEnv(t);
  const suspendGate = deferred();
  const commands = [];
  const { createdUrls, revokedUrls } = patchApiAndUrls(t, {
    runCommand: async (name, payload) => {
      commands.push({ name, payload });
      if (name === "listing.suspend") return suspendGate.promise;
      return {};
    },
  });

  let revisedCount = 0;
  const root = createRoot(dom.container);
  await act(async () => {
    root.render(
      React.createElement(ClearanceReviseDrawer, {
        lot: makeLot({ listingState: "PUBLISHED" }),
        suppliers: BASE_SUPPLIERS,
        canEdit: true,
        canReadInventory: true,
        onClose: () => {},
        onResubmit: async () => {},
        onRevised: async () => {
          revisedCount += 1;
        },
      }),
    );
    await dom.flush();
  });

  const findBtn = (text) =>
    dom.findAll(
      dom.container,
      (n) => n.tagName === "BUTTON" && n.textContent.trim() === text,
    )[0];
  const findByAria = (label) =>
    dom.findAll(
      dom.container,
      (n) => n.getAttribute?.("aria-label") === label,
    )[0];

  await act(async () => {
    await dom.uploadFiles(findByAria("上传商品实拍图片"), [
      new File([new Uint8Array(16).fill(8)], "mid.jpg", { type: "image/jpeg" }),
    ]);
    await dom.flush();
  });
  await act(async () => {
    dom.click(findBtn("下架并保存修改"));
    await dom.flush();
  });
  assert.deepEqual(
    commands.map((c) => c.name),
    ["listing.suspend"],
  );

  // Unmount while listing.suspend is in flight
  await act(async () => {
    root.unmount();
    await dom.flush();
  });
  await act(async () => {
    suspendGate.resolve({});
    await dom.flush();
  });

  assert.deepEqual(
    commands.map((c) => c.name),
    ["listing.suspend"],
  );
  assert.equal(revisedCount, 0);
  assert.deepEqual(revokedUrls, [createdUrls[0]]);
});
