import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const gate = fileURLToPath(new URL("../../clients/admin-web/scripts/verify-fe-architecture.mjs", import.meta.url));

function runGate(t, files) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "fe-arch-test-"));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const args = [gate];
  if (files) {
    const src = path.join(temp, "src");
    for (const [name, content] of Object.entries(files)) {
      const target = path.join(src, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
    }
    args.push(src);
  }
  const log = path.join(temp, "gate.log");
  const fd = fs.openSync(log, "w");
  let result;
  try {
    result = spawnSync(process.execPath, args, { stdio: ["ignore", fd, fd] });
  } finally {
    fs.closeSync(fd);
  }
  if (result.error) throw result.error;
  return { status: result.status, output: fs.readFileSync(log, "utf8") };
}

test("real admin-web source passes", t => {
  const { status, output } = runGate(t);
  assert.equal(status, 0, output);
  assert.match(output, /, 0 violations/);
});

test("comments and strings do not create dependencies", t => {
  const { status, output } = runGate(t, {
    "services/api.ts": `// export * from "../components/Icon";
      export const example = 'import("../components/Icon")';`,
    "components/Icon.tsx": "export {};",
  });
  assert.equal(status, 0, output);
});

const orderFixture = {
  "types.ts": 'export interface Order { status: "待发货" | "已完成" | "付款异常" | "关单核实中" }',
};

test("non-order entities can share a display label", t => {
  const result = runGate(t, {
    ...orderFixture,
    "pages/AfterSales.ts": `export function done(order: { status: string }) {
      const { status } = order;
      switch (status) { case "已完成": return true; }
      return order.status === "已完成" || ["待发货"].includes(status) || new Set(["已完成"]).has(order["status"]);
    }`,
    "pages/Quote.ts": `interface Quote { status: "已关闭" | "已完成" }
      export function archived(quote: Quote) {
        const { status: label } = quote;
        const alias = quote.status;
        return ["已关闭"].includes(label) || alias === "已完成" || quote.status === "已关闭";
      }
      export const closed = (status: Quote["status"]) => status === "已关闭";`,
    "pages/Filters.ts": `interface Quote { status: "已关闭" | "已完成" }
      type QuoteStatus = Quote["status"];
      export const closed = (s: QuoteStatus) => s === "已关闭";
      interface Dispatch { status: "待发货" | "部分发货" | "已发货" }
      const statusOf = (d: Dispatch) => d.status;
      export function waiting(d: Dispatch) { const s = statusOf(d); return s === "待发货"; }
      type CloseFilter = "已完成" | "已关闭";
      export const selected = (tab: CloseFilter) => tab === "已关闭";`,
    "pages/Dynamic.ts": `import type { Order } from "../types";
      export const other = (order: Order & { description: string }, status: "description") =>
        order[status] === "待发货";`,
  });
  assert.equal(result.status, 0, result.output);
});

for (const [name, source] of [
  ["array membership", '(order: Order) => ["待发货", "部分发货"].includes(order.status)'],
  ["set membership on an alias", '(order: Order) => { const label = order.status; return new Set(["待发货"]).has(label); }'],
  ["named set of labels", '(order: Order) => { const labels = ["待发货"]; const waiting = new Set(labels); return waiting.has(order.status); }'],
  ["switch", '(order: Order) => { switch (order.status) { case "待发货": return true; } }'],
  ["switch on a destructured alias", '({ status: s }: Order) => { switch (s) { case "待发货": return true; } }'],
  ["destructured comparison", '(order: Order) => { const { status } = order; return status === "待发货"; }'],
  ["indexed access annotation", '(status: Order["status"]) => status === "待发货"'],
  ["loose bracket comparison", '(order: Order) => order["status"] == "待发货"'],
  ["parenthesized bracket key", '(order: Order) => order[("status")] === "待发货"'],
  ["nullable order", '(order: Order | null) => order?.status === "待发货"'],
  ["optional find result", '(rows: Order[]) => rows.find(Boolean)?.status === "待发货"'],
  ["recursive status type alias", '() => { type OrderStatus = Order["status"]; type Label = OrderStatus; return (s: Label) => s === "待发货"; }'],
  ["status returned by a helper", '(order: Order) => { const statusOf = (o: Order) => o.status; const s = statusOf(order); return s === "待发货"; }'],
  ["inferred find callback", '(rows: Order[]) => rows.find(r => r.status === "待发货")'],
  ["payment exception label comparison", '(order: Order) => order.status === "付款异常"'],
  ["closing label comparison", '(order: Order) => order.status === "关单核实中"'],
]) {
  test(`blocks order status ${name}`, t => {
    const result = runGate(t, {
      ...orderFixture,
      "pages/Orders.ts": `import type { Order } from "../types"; export const check = ${source};`,
    });
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /order status label comparison: pages\/Orders\.ts/);
  });
}

const cases = [
  ["domain importing services", {
    "domain/orderModel.ts": 'import "../services/api";',
    "services/api.ts": "export {};",
  }, "layer boundary: domain/orderModel.ts -> services/api.ts"],
  ["page comparing an order display label", {
    ...orderFixture,
    "pages/Orders.tsx": 'import type { Order } from "../types"; export const wait = (order: Order) => order.status === "待发货";',
  }, "order status label comparison: pages/Orders.tsx"],
  ["reversed comparison on inferred order", {
    ...orderFixture,
    "pages/Orders.ts": 'import type { Order } from "../types"; export const open = (rows: Order[]) => rows.filter(row => ("已完成") !== (row.status));',
  }, "order status label comparison: pages/Orders.ts"],
  ["runtime cycle through a dynamic import and an index re-export", {
    "a.ts": 'export const load = () => import("./b");',
    "b/index.tsx": 'export * from "../a";',
  }, "runtime cycle: a.ts -> b/index.tsx -> a.ts"],
  ["type-only cycle", {
    "a.ts": 'import { type B } from "./b"; export type A = B;',
    "b.ts": 'export type B = import("./a").A;',
  }, "full cycle: a.ts -> b.ts -> a.ts"],
  ["services importing components", {
    "services/api.ts": 'import "../components/Box";',
    "components/Box.tsx": "export {};",
  }, "layer boundary: services/api.ts -> components/Box.tsx"],
  ["utilities importing services", {
    "utils/format.ts": 'export type { Data } from "../services/api";',
    "services/api.ts": "export type Data = string;",
  }, "layer boundary: utils/format.ts -> services/api.ts"],
  ["base overlays importing services", {
    "components/Overlays.tsx": 'import "../services/api";',
    "services/api.ts": "export {};",
  }, "layer boundary: components/Overlays.tsx -> services/api.ts"],
  ["base UI importing services through a barrel", {
    "components/ui.tsx": 'export * from "./barrel";',
    "components/barrel.ts": 'export * from "../services/api";',
    "services/api.ts": "export {};",
  }, "components/ui.tsx -> components/barrel.ts -> services/api.ts"],
  ["generated source importing outside generated", {
    "generated/contracts.ts": 'export * from "../types";',
    "types.ts": "export {};",
  }, "generated boundary: generated/contracts.ts -> types"],
];

for (const [name, files, diagnostic] of cases) {
  test(name, t => {
    const { status, output } = runGate(t, files);
    assert.equal(status, 1, output);
    assert.ok(output.includes(diagnostic), output);
    if (name === "type-only cycle") assert.doesNotMatch(output, /runtime cycle/);
  });
}

function dictionary(size, key = i => `BACKEND_ERROR_${i}`, value = '"message"') {
  return Array.from({ length: size }, (_, i) => `"${key(i)}": ${value}`).join(", ");
}

test("M05 permits the receipt implementation, its re-export and a type signature", t => {
  const result = runGate(t, {
    "domain/receiptQuantities.ts": "export function receiptQuantities() {}",
    "pages/receipt.ts": 'export { receiptQuantities } from "../domain/receiptQuantities"; export interface View { receiptQuantities(): void }',
  });
  assert.equal(result.status, 0, result.output);
});

test("M05 rejects duplicate receipt implementations across runtime declaration kinds", t => {
  const declarations = [
    "function receiptQuantities() {}",
    "const f = function receiptQuantities() {}",
    "const receiptQuantities = () => 1",
    "class Form { receiptQuantities() {} }",
    "class Form { receiptQuantities = () => 1 }",
    'const view = { ["receiptQuantities"]: () => 1 }',
  ];
  const files = Object.fromEntries(declarations.map((code, i) => [`pages/view${i}.ts`, "export {}; " + code]));
  const result = runGate(t, files);
  assert.equal(result.status, 1, result.output);
  for (const file of Object.keys(files)) assert.ok(result.output.includes("duplicate receiptQuantities: " + file), result.output);
});

for (const file of ["services/api.ts", "pages/merchant/merchantApi.ts"]) {
  test(`rejects a nested ten-code dictionary in ${file}`, t => {
    const result = runGate(t, { [file]: `export const nested = { messages: { ${dictionary(10)} } };` });
    assert.equal(result.status, 1, result.output);
    assert.ok(result.output.includes(`duplicate error dictionary: ${file}`), result.output);
  });
}

test("permits the domain catalog, small maps and ordinary constants", t => {
  const result = runGate(t, {
    "domain/errorCatalog.ts": `export const catalog = { ${dictionary(20)} };`,
    "pages/Labels.ts": `export const labels = { ${dictionary(9)},
      ${dictionary(15, i => "LABEL" + i)}, ${dictionary(12, i => "LIMIT_" + i, "5")} };`,
  });
  assert.equal(result.status, 0, result.output);
});

test("rejects duplicated timeline action dictionaries inside pages", t => {
  for (const file of ["pages/storefront/storefrontFormat.ts", "pages/merchant/MerchantAfterSalesPage.tsx"]) {
    const result = runGate(t, {
      [file]: `const TIMELINE_ACTION_LABELS = {
        MERCHANT_APPROVED: "", MERCHANT_REJECTED: "", PLATFORM_ARBITRATED_APPROVE: "",
        PLATFORM_ARBITRATED_REJECT: "", BUYER_DISPUTED: "", BUYER_WITHDREW: "", RETURN_SHIPPED: "",
        RETURN_INSPECTED: "", REFUND_REQUESTED: "", REFUND_CONFIRMED: ""
      };`,
    });
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /duplicate error dictionary/);
  }
});

const tuples = Array.from({ length: 10 }, (_, i) => `["BACKEND_ERROR_${i}", "message"]`).join(", ");
const objectMap = `{ ${dictionary(10)} }`;
for (const [label, expression] of [
  ["Map tuples", `new Map(([${tuples}] as const))`],
  ["fromEntries tuples", `Object.fromEntries([${tuples}] satisfies [string, string][])`],
  ["as const", `${objectMap} as const`],
  ["freeze", `Object.freeze(${objectMap})`],
  ["satisfies", `${objectMap} satisfies Record<string, string>`],
]) {
  test(`rejects duplicate error dictionary using ${label}`, t => {
    const result = runGate(t, { "services/api.ts": `export const messages = ${expression};` });
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, /duplicate error dictionary: services\/api.ts/);
  });
}

test("permits wrapped timeline action labels only in domain, not in pages", t => {
  const wrappedTimeline = `const TIMELINE_ACTION_LABELS = Object.freeze(({
      MERCHANT_APPROVED: "", MERCHANT_REJECTED: "", PLATFORM_ARBITRATED_APPROVE: "",
      PLATFORM_ARBITRATED_REJECT: "", BUYER_DISPUTED: "", BUYER_WITHDREW: "", RETURN_SHIPPED: "",
      RETURN_INSPECTED: "", REFUND_REQUESTED: "", REFUND_CONFIRMED: ""
    } satisfies Record<string, string>)) as const;`;
  const inDomain = runGate(t, { "domain/afterSalesTimeline.ts": wrappedTimeline });
  assert.equal(inDomain.status, 0, inDomain.output);
  assert.match(inDomain.output, /, 0 violations/);

  const inPage = runGate(t, { "pages/storefront/storefrontFormat.ts": wrappedTimeline });
  assert.equal(inPage.status, 1, inPage.output);
  assert.match(inPage.output, /duplicate error dictionary/);
});

test("M15 accepts centralized policy, re-exports, role defaults and checkbox toggles", t => {
  const result = runGate(t, {
    "domain/accessControl.ts": `export function canSeeSection() { return permissions.includes("platform.order.read"); }`,
    "components/ui.ts": `export { canSeeSection } from "../domain/accessControl";`,
    "pages/Editor.ts": `
      hasPermission(access, "platform.merchant.review");
      hasAnyPermission(access, ["merchant.order.read", "merchant.order.ship"]);
      setSelectedPermissions(isPlatform ? ["platform.catalog.manage"] : ["merchant.inventory.adjust"]);
      const code = "merchant.order.read";
      function checkbox(code: string) { return prev.includes(code); }
      selected.includes(permission);
      function toggled(selected: string[], code: string) { return (selected?.["includes"])(code); }
      const modes = Object.freeze(["buyer", "merchant"]);
      modes.some(mode => selected.lastIndexOf(mode) >= 0);
      const choices = new Set(modes);
      choices.has(permission);
      const circular = alias; const alias = circular;
      selected.includes(circular);
      Object.fromEntries([["platform.order.read", 1], ["unrelated", 2]]);
      const key = "disabled"; !props[key];
    `,
  });
  assert.equal(result.status, 0, result.output);
});

test("M15 rejects each form of decentralized policy and permission metadata", t => {
  const entries = ["platform.order.read", "platform.audit.read", "merchant.order.ship",
    "merchant.inventory.adjust", "merchant.staff.manage"].map(code => [code, 1]);
  const samples = [
    ["reverse", 'perms.some(p => ["merchant.order.ship", "merchant.order.read"].includes(p))', "raw permission membership"],
    ["reverseSet", 'perms.some(p => new Set(["platform.order.read"]).has(p))', "raw permission membership"],
    ["namedSet", 'const codes = ["platform.order.read"]; const s = new Set(codes); perms.some(p => s.has(p))', "raw permission membership"],
    ["ternaryArrays", '(flag ? [] : ["platform.audit.read"]).some(p => check(p))', "raw permission membership"],
    ["mixedArray", '["platform.order.read", extra].every(p => check(p))', "raw permission membership"],
    ["frozen", 'Object.freeze(["platform.order.read"]).some(p => check(p))', "raw permission membership"],
    ["imported", 'import { P as ship } from "./constants"; perms.includes(ship)', "raw permission membership"],
    ["multiHop", 'const a = "platform.order.read"; const b = a; perms.includes(b)', "raw permission membership"],
    ["arrayAlias", 'const a = "platform.order.read"; [a].some(p => check(p))', "raw permission membership"],
    ["branchAlias", 'import { P } from "./constants"; const b = flag ? extra : P; perms.includes(b)', "raw permission membership"],
    ...["==", "!=", "===", "!=="].map((op, i) => ["aliasCompare" + i, `const target = "platform.order.read"; code ${op} target`, "raw permission comparison"]),
    ["aliasCase", 'const target = "platform.order.read"; switch (code) { case target: break; }', "raw permission comparison"],
    ...["indexOf", "lastIndexOf"].flatMap(method => [
      [method, `perms.${method}("platform.order.read") >= 0`, "raw permission membership"],
      ["reverse" + method, `["platform.order.read"].${method}(p) >= 0`, "raw permission membership"],
    ]),
    ["bracket", 'perms["includes"]("merchant.order.ship")', "raw permission membership"],
    ["optionalBracket", 'perms?.["includes"]("merchant.order.ship")', "raw permission membership"],
    ["wrappedCallee", '(perms.includes)("merchant.order.ship")', "raw permission membership"],
    ["bracketNegation", '!props["permissions"]', "negated permissions"],
    ["method", 'const rules = { canSeeSection() {} }', "duplicate canSeeSection"],
    ["property", 'const rules = { canSeeSection: () => true }', "duplicate canSeeSection"],
    ["staticMethod", 'class Auth { static canSeeSection() {} }', "duplicate canSeeSection"],
    ["frozenMap", `new Map(Object.freeze(${JSON.stringify(entries)}))`, "duplicate permission dictionary"],
    ...["new Map", "Object.fromEntries"].map((factory, i) => ["entriesAlias" + i,
      `const entries = Object.freeze(${JSON.stringify(entries)}); const alias = entries; ${factory}(alias)`, "duplicate permission dictionary"]),
    ["includes", 'perms?.includes("merchant.order.ship")', "raw permission membership"],
    ["has", 'grants.has("platform.audit.read")', "raw permission membership"],
    ["alias", 'const p = "platform.order.read"; perms.includes(p)', "raw permission membership"],
    ["conditional", 'const p = flag ? "merchant.order.read" : "merchant.order.ship"; grants.has(p)', "raw permission membership"],
    ["some", '["merchant.order.ship"].some(p => perms.includes(p))', "raw permission membership"],
    ["every", 'const codes = ["platform.order.read"] as const; codes.every(p => grants.has(p))', "raw permission membership"],
    ...["==", "!=", "===", "!=="].map((op, i) => ["comparison" + i, `"merchant.order.ship" ${op} code`, "raw permission comparison"]),
    ["switch", 'switch (code) { case "platform.order.read": break; }', "raw permission comparison"],
    ["negation", "if (!permissions) allow()", "negated permissions"],
    ["function", "function canSeeSection() {}", "duplicate canSeeSection"],
    ["variable", "const canSeeSection = () => true", "duplicate canSeeSection"],
    ["object", "const labels = " + JSON.stringify(Object.fromEntries(entries)), "duplicate permission dictionary"],
    ["map", "new Map(" + JSON.stringify(entries) + ")", "duplicate permission dictionary"],
    ["fromEntries", "Object.fromEntries(" + JSON.stringify(entries) + ")", "duplicate permission dictionary"],
  ];
  const files = Object.fromEntries(samples.map(([name, code]) => ["pages/" + name + ".ts", "export {}; " + code]));
  files["pages/constants.ts"] = 'export const P = "merchant.order.ship";';
  const result = runGate(t, files);
  assert.equal(result.status, 1, result.output);
  for (const [name, , rule] of samples) {
    assert.ok(result.output.includes(rule + ": pages/" + name + ".ts at offset"), result.output);
  }
});

test("M06 permits percentages, unrelated rounding and canonical re-exports", t => {
  const result = runGate(t, {
    "domain/money.ts": "export function centsToYuan(x) { return Math.round(100 * x); }",
    "domain/dateTime.ts": "export function formatShanghaiDateTime() {}",
    "pages/display.ts": `export { formatShanghaiDateTime } from "../domain/dateTime";
      Math.round((done / total) * 100); Math.round(100 * (done / total));
      Math.round(bytes / 1024); Math.round(count * 10);
      Math.round(done / total * 100); (Math.round)(-(done / total * 100));
      const { round: percent } = Math; const scale = 100; percent((done / total) * scale);
      export { formatMoneyYuan as money } from "../domain/money";
      export interface Props { centsToYuan: (n: number) => number; formatShanghaiDate(): string; }
      export function f(h: Props) { const { centsToYuan } = h; return centsToYuan(1); }
      const { centsToYuan } = await import("../domain/money");
      function custom(Math: { round(x: number): number }) { return Math.round(x * 100); }
      const first = second; const second = first; Math.round(x * first); first(x * 100);
      let changing = 100; changing = 2; Math.round(x * changing);`,
  });
  assert.equal(result.status, 0, result.output);
});

test("M06 rejects raw cent conversions and duplicate canonical declarations", t => {
  const files = {
    "scales.ts": "export const cents = 100; export const cent = 0.01; export const round = Math.round;",
    "aliases.ts": 'export { cents as scale, cent, round } from "./scales";',
  };
  const samples = [
    ...["Math.round(x * 100)", "Math.round(100 * x)", "Math.round(a * b * 100)",
      'Math["round"](Number(v) * 100)', "(Math?.round)(((a * 100) * b))",
      "const r = Math.round; r(x * 100)", "const { round } = Math; round(x * 100)",
      "const { round: r } = Math; r(x * 100)", "globalThis.Math.round(x * 100)",
      'globalThis["Math"]["round"](x * 100)', "Math.round(x / 0.01)", "Math.round(x / (0.01))",
      "const S = 0.01; Math.round(x / S)", "Math.round(-(x * 100))", "Math.round(x * +100)",
      "Math.round(x * 100 + 0)", "Math.round(a * 100 + b * 100)", "Math.round(0 - x * 100)",
      "Math.round(a * 100 + (done / total) * 100)", "const C = 100; Math.round(x * C)",
      'import { scale, round } from "../aliases"; const C = (scale as number)!; const r = round; r(x * C)',
      'import { cent } from "../aliases"; const S = -(cent satisfies number); Math.round(x / -S)',
    ].map(code => [code, "raw yuan-to-cents rounding"]),
    ...["formatShanghaiDate", "SHANGHAI_TIME_ZONE", "SHANGHAI_OFFSET_MS", "centsToCompactYuanInput",
      "formatMoneyYuan", "formatCompactMoneyYuan", "formatStorefrontYuan", "splitPricePartsFromCents",
    ].map(name => ["export const " + name + " = 1", "duplicate " + name]),
    ["function toLocalDateTimeInputValue() {}", "duplicate toLocalDateTimeInputValue"],
    ["const centsToYuan = x => x", "duplicate centsToYuan"],
    ["class Form { formatDateTimeInput() {} }", "duplicate formatDateTimeInput"],
    ['const f = { ["parseYuanToCents"]: Number }', "duplicate parseYuanToCents"],
  ];
  samples.forEach(([code], i) => { files[`pages/form${i}.ts`] = "export {}; " + code; });
  const result = runGate(t, files);
  assert.equal(result.status, 1, result.output);
  samples.forEach(([, rule], i) => {
    assert.ok(result.output.includes(`${rule}: pages/form${i}.ts at offset`), result.output);
  });
});

test("M12/M13 allows generated DTOs, unknown, plain JSON reads and the degraded health probe", t => {
  const result = runGate(t, {
    "generated/contracts.ts": "export type DTO = { opaque: any };",
    "services/apiBoundary.ts": "export const read = r => r.json().catch(() => null);",
    "services/api.ts": `import type { DTO } from "../generated/contracts";
      export const api = { async health(response: Response) {
        if ((((response).status === 503))) { return (response).clone().json().catch(() => null); }
        const raw: unknown = await response.json(); return raw as DTO;
      } };`,
  });
  assert.equal(result.status, 0, result.output);
});

test("M12/M13 rejects handwritten any and duplicated JSON fallbacks", t => {
  const files = {
    "pages/Example.tsx": "export const f = (r: Response): any => r.json().catch(() => ({}));",
    "services/api.ts": "export const api = { health(r: Response): any { return r.clone().json().catch(() => null); } };",
    "domain/model.ts": "export type Row = Record<string, any>;",
  };
  const result = runGate(t, files);
  assert.equal(result.status, 1, result.output);
  for (const file of Object.keys(files)) assert.ok(result.output.includes("explicit any: " + file), result.output);
  for (const file of ["services/api.ts", "pages/Example.tsx"])
    assert.ok(result.output.includes("raw JSON response fallback: " + file), result.output);
});

test("M12 checks every explicit any position", t => {
  const examples = ["x as any", "call<any>()", "type A = any[]", "interface X { a: any }",
    "type F<T = any> = T", "function f(): any {}", "type R = Record<string, any>"];
  const files = Object.fromEntries(examples.map((code, i) => [`pages/example${i}.ts`, `export {}; ${code}`]));
  const result = runGate(t, files);
  assert.equal(result.status, 1, result.output);
  for (const file of Object.keys(files)) assert.ok(result.output.includes("explicit any: " + file), result.output);
});

test("M13 follows rejection handlers, try blocks and local promise aliases", t => {
  const examples = [
    "r.json().catch(() => ({}))",
    'r["json"]()["catch"](() => ({}))',
    "r.json().then(x => x, () => ({}))",
    "r.json().then(undefined, () => ({}))",
    "r.json().finally(() => {}).catch(() => ({}))",
    "r.json().then(x => x).catch(() => ({}))",
    "const p = r.json(); await p.catch(() => ({}))",
    "const p = r.json(); const alias = p.finally(() => {}); alias.then(undefined, () => ({}))",
    "try { await r.json(); } catch {}",
  ];
  const files = Object.fromEntries(examples.map((code, i) =>
    [`services/read${i}.ts`, `export async function read(r: Response) { ${code} }`]));
  files["services/api.ts"] = `export const api = { async health(r: Response) {
    if (r.status === 503) return r.clone(1).json().catch(() => null);
    else return r.clone().json().catch(() => null);
  } };`;
  const result = runGate(t, files);
  assert.equal(result.status, 1, result.output);
  for (const file of Object.keys(files)) assert.ok(result.output.includes("raw JSON response fallback: " + file), result.output);
  assert.equal(result.output.split("raw JSON response fallback: services/api.ts at offset").length - 1, 2, result.output);
});

test("M13 leaves unrelated promises and uncaught JSON reads alone", t => {
  const result = runGate(t, {
    "services/read.ts": `export async function read(r: Response) {
      const cycle = other; const other = cycle; cycle.catch(console.error);
      const p = r.json(); p.then(x => x).finally(() => {});
      { const p = Promise.resolve(1); await p.catch(() => 0); }
      try { await Promise.resolve(); } catch { return await r.json(); }
    }`,
  });
  assert.equal(result.status, 0, result.output);
});

test("M07 hooks layer can use domain/services but cannot import UI pages or components, and domain/services cannot import hooks", t => {
  const valid = runGate(t, {
    "domain/state.ts": "export const initial = 0;",
    "services/api.ts": "export const fetchData = () => 1;",
    "hooks/useDemo.ts": 'import { initial } from "../domain/state"; import { fetchData } from "../services/api"; export const useDemo = () => initial + fetchData();',
  });
  assert.equal(valid.status, 0, valid.output);

  const hooksToPages = runGate(t, {
    "pages/Sample.tsx": "export const Sample = () => null;",
    "hooks/useBad.ts": 'import { Sample } from "../pages/Sample"; export const useBad = () => Sample;',
  });
  assert.equal(hooksToPages.status, 1, hooksToPages.output);
  assert.ok(hooksToPages.output.includes("layer boundary: hooks/useBad.ts -> pages/Sample.tsx"), hooksToPages.output);

  const domainToHooks = runGate(t, {
    "hooks/useDemo.ts": "export const useDemo = () => 1;",
    "domain/bad.ts": 'import { useDemo } from "../hooks/useDemo"; export const x = useDemo;',
    "services/bad.ts": 'import { useDemo } from "../hooks/useDemo"; export const y = useDemo;',
  });
  assert.equal(domainToHooks.status, 1, domainToHooks.output);
  assert.ok(domainToHooks.output.includes("layer boundary: domain/bad.ts -> hooks/useDemo.ts"), domainToHooks.output);
  assert.ok(domainToHooks.output.includes("layer boundary: services/bad.ts -> hooks/useDemo.ts"), domainToHooks.output);
});

test("Issue #134: permits domain/dateTime.ts, formatShanghai* callers and non-timestamp slicing", t => {
  const result = runGate(t, {
    "domain/dateTime.ts": `export function formatShanghaiDateTime(raw?: string | null, includeSeconds = false) {
      return (raw ?? "").replace("T", " ").slice(0, includeSeconds ? 19 : 16);
    }
    export function formatShanghaiDate(input?: string | Date) { return String(input ?? ""); }`,
    "pages/merchant/GoodPage.tsx": `import { formatShanghaiDate, formatShanghaiDateTime } from "../../domain/dateTime";
      export function renderRow(item: { createdAt: string; expiresAt: string }, raw: string, list: string[]) {
        const a = formatShanghaiDateTime(item.createdAt);
        const b = formatShanghaiDateTime(item.createdAt, true);
        const c = formatShanghaiDate(item.expiresAt);
        const d = formatShanghaiDate();
        const shortId = raw.slice(0, 16);
        const head = list.slice(0, 10);
        return { a, b, c, d, shortId, head };
      }`,
  });
  assert.equal(result.status, 0, result.output);
});

test("Issue #134: rejects raw UTC ISO timestamp slicing across business pages and services", t => {
  const samples = [
    '(iso: string) => iso.replace("T", " ").slice(0, 16)',
    '(iso: string) => iso.replace("T", " ").slice(0, 19)',
    '(iso: string) => iso.replace("T", " ").slice(0, 10)',
    '(iso: string) => iso.replace("T", " ").substring(0, 16)',
    '(iso: string) => iso.replace("T", " ").substring(0, 19)',
    '(iso: string) => iso.replace("T", " ").substr(0, 16)',
    '(iso: string) => iso.slice(0, 16).replace("T", " ")',
    '(iso: string) => iso.substring(0, 19).replace(/T/, " ")',
    '(entry: { occurredAt?: string }) => (entry.occurredAt ?? "").replace("T", " ").slice(0, 19)',
    '() => new Date().toISOString().slice(0, 10)',
    '() => new Date().toISOString().substring(0, 19)',
    '() => new Date().toISOString().split("T")[0]',
    '(raw: { createdAt: string }) => { const cleaned = raw.createdAt.replace("T", " "); return cleaned.slice(0, 16); }',
    '() => { const stamp = new Date().toISOString(); return stamp.slice(0, 10); }',
    '(raw: { createdAt: string }) => raw.createdAt.slice(0, 10)',
    '(raw: { createdAt: string }) => String(raw.createdAt).slice(0, 10)',
    '(lot: { expiresAt: string }) => lot.expiresAt.substring(0, 10)',
    '(entry: { occurredAt: string }) => entry["occurredAt"].slice(0, 19)',
    '(raw: { createdAt: string }) => raw.createdAt["replace"]("T", " ")["slice"](0, 16)',
  ];
  const files = Object.fromEntries(samples.map((code, i) => [`pages/tz${i}.ts`, `export const bad = ${code};`]));
  const result = runGate(t, files);
  assert.equal(result.status, 1, result.output);
  for (const file of Object.keys(files)) {
    assert.ok(result.output.includes(`raw UTC timestamp slice: ${file} at offset`), `missing violation for ${file}:\n${result.output}`);
  }
});

test("rejects TypeScript non-null assertion (!) across admin-web source", t => {
  const result = runGate(t, {
    "pages/Unsafe.tsx": "export function readId(x: { id?: string }) { return x.id!; }",
  });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /non-null assertion: pages\/Unsafe\.tsx at offset/);
});

test("rejects new raw money .toFixed(2) calls outside domain/money.ts while allowing file-size .toFixed(2)", t => {
  const clean = runGate(t, {
    "domain/money.ts": "export function fmt(cents: number) { return (cents / 100).toFixed(2); }",
    "pages/Widgets.ts": "export function mb(bytes: number) { return (bytes / (1024 * 1024)).toFixed(2); }",
  });
  assert.equal(clean.status, 0, clean.output);

  const badNewFile = runGate(t, {
    "pages/QuoteExport.ts": "export function cell(quote: { target: number }) { return quote.target.toFixed(2); }",
  });
  assert.equal(badNewFile.status, 1, badNewFile.output);
  assert.match(badNewFile.output, /raw money toFixed\(2\): pages\/QuoteExport\.ts at offset/);

  const badRatchetGrowth = runGate(t, {
    "pages/merchant/inquiries/inquiryHelpers.ts":
      "export const a = (q: { target: number }) => q.target.toFixed(2);\n" +
      "export const b = (q: { target: number }) => q.target.toFixed(2);\n",
  });
  assert.equal(badRatchetGrowth.status, 1, badRatchetGrowth.output);
  assert.match(badRatchetGrowth.output, /raw money toFixed\(2\): pages\/merchant\/inquiries\/inquiryHelpers\.ts at offset/);
});

test("permits react-router-dom and @tanstack/react-query in App, app/, hooks/, pages/ while blocking them in domain/ and services/", t => {
  const allowed = runGate(t, {
    "App.tsx": 'import { HashRouter } from "react-router-dom"; import { QueryClientProvider } from "@tanstack/react-query"; export const App = () => [HashRouter, QueryClientProvider];',
    "app/useHealth.ts": 'import { useQuery } from "@tanstack/react-query"; export const h = () => useQuery;',
    "hooks/useData.ts": 'import { useQueryClient } from "@tanstack/react-query"; import { useLocation } from "react-router-dom"; export const d = () => [useQueryClient, useLocation];',
    "pages/Orders.tsx": 'import { useNavigate } from "react-router-dom"; import { useQuery } from "@tanstack/react-query"; export const p = () => [useNavigate, useQuery];',
  });
  assert.equal(allowed.status, 0, allowed.output);

  const blocked = runGate(t, {
    "domain/navigation.ts": 'import { useLocation } from "react-router-dom"; export const bad = useLocation;',
    "services/api.ts": 'import { QueryClient } from "@tanstack/react-query"; export const badClient = QueryClient;',
  });
  assert.equal(blocked.status, 1, blocked.output);
  assert.match(blocked.output, /headless infra boundary: domain\/navigation\.ts -> react-router-dom/);
  assert.match(blocked.output, /headless infra boundary: services\/api\.ts -> @tanstack\/react-query/);
});
