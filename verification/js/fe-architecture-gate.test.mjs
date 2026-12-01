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

const cases = [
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
