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
  "types.ts": 'export interface Order { status: "待发货" | "已完成" }',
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

test("timeline exception only covers known event keys", t => {
  const result = runGate(t, {
    "pages/storefront/storefrontFormat.ts": `const TIMELINE_ACTION_LABELS = {
      MERCHANT_APPROVED: "", MERCHANT_REJECTED: "", PLATFORM_ARBITRATED_APPROVE: "",
      PLATFORM_ARBITRATED_REJECT: "", BUYER_DISPUTED: "", BUYER_WITHDREW: "", RETURN_SHIPPED: "",
      RETURN_INSPECTED: "", REFUND_REQUESTED: "", REFUND_CONFIRMED: "", INVALID_REASON: ""
    };`,
  });
  assert.equal(result.status, 1, result.output);
  assert.match(result.output, /duplicate error dictionary/);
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

test("permits wrapped timeline action labels", t => {
  const result = runGate(t, {
    "pages/storefront/storefrontFormat.ts": `const TIMELINE_ACTION_LABELS = Object.freeze(({
      MERCHANT_APPROVED: "", MERCHANT_REJECTED: "", PLATFORM_ARBITRATED_APPROVE: "",
      PLATFORM_ARBITRATED_REJECT: "", BUYER_DISPUTED: "", BUYER_WITHDREW: "", RETURN_SHIPPED: "",
      RETURN_INSPECTED: "", REFUND_REQUESTED: "", REFUND_CONFIRMED: ""
    } satisfies Record<string, string>)) as const;`,
  });
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /, 0 violations/);
});
