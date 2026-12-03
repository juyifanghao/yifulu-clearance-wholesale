import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  collectFrontendMetrics,
  countLines,
} from "../../clients/admin-web/scripts/collect-readability.mjs";

const COLLECTOR_PATH = fileURLToPath(
  new URL("../../clients/admin-web/scripts/collect-readability.mjs", import.meta.url)
);

function makeFixture(t, files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fe-readability-js-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [relPath, content] of Object.entries(files)) {
    const target = path.join(root, relPath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return root;
}

test("countLines handles LF, CRLF, CR, empty, trailing newline, and Unicode separators", () => {
  assert.equal(countLines(""), 0);
  assert.equal(countLines("a"), 1);
  assert.equal(countLines("a\n"), 1);
  assert.equal(countLines("a\r\n"), 1);
  assert.equal(countLines("a\r"), 1);
  assert.equal(countLines("\n"), 1);
  assert.equal(countLines("\r\n"), 1);
  assert.equal(countLines("a\nb"), 2);
  assert.equal(countLines("a\nb\n"), 2);
  assert.equal(countLines("a\r\nb\r\n"), 2);
  assert.equal(countLines("a\n\n"), 2);
  assert.equal(countLines("a\r\nb\nc"), 3);
  // Unicode U+2028 inside a string literal must not falsely split physical lines.
  assert.equal(countLines("const s = 'x\u2028y';\n"), 1);
});

test("handles memo(forwardRef), anonymous default export, React.createElement in JS, and CJS require", async (t) => {
  const root = makeFixture(t, {
    "clients/admin-web/src/Wrapped.tsx": `
      import React, { forwardRef, memo, useState } from "react";
      export const FancyInput = memo(
        forwardRef<HTMLInputElement, { label: string }>((props, ref) => {
          const [val, setVal] = useState("");
          const [dirty] = React.useState(false);
          return <input ref={ref} value={val} aria-label={props.label + String(dirty)} />;
        })
      );
      export default () => {
        const [step] = useState(1);
        return <div>{step}</div>;
      };
    `,
    "clients/admin-web/src/LegacyJs.js": `
      const React = require("react");
      const { useState: useReqState } = require("react");
      export function LegacyBox() {
        const [a] = React.useState(0);
        const [b] = useReqState(1);
        return React.createElement("div", null, a + b);
      }
    `,
  });

  const metrics = await collectFrontendMetrics(root);
  assert.deepEqual(metrics.frontend_component_use_state, {
    "clients/admin-web/src/LegacyJs.js#LegacyBox": 2,
    "clients/admin-web/src/Wrapped.tsx#FancyInput": 2,
    "clients/admin-web/src/Wrapped.tsx#default": 1,
  });
});

test("disambiguates duplicate scoped component names and respects type-only imports & block shadowing", async (t) => {
  const root = makeFixture(t, {
    "clients/admin-web/src/Edge.tsx": `
      import type { useState as TypeOnlyState } from "react";
      import { useState } from "react";

      export function Host({ flag }: { flag: boolean }) {
        const [top] = useState(0);
        if (flag) {
          function Row() {
            const [r1] = useState(1);
            return <div>{r1}</div>;
          }
          return <section>{top}<Row /></section>;
        } else {
          function Row() {
            const [r1] = useState(1);
            const [r2] = useState(2);
            return <div>{r1}{r2}</div>;
          }
          return <section>{top}<Row /></section>;
        }
      }

      export function LocalShadow() {
        const [real] = useState(0);
        {
          const useState = (x: number) => [x];
          useState(99);
        }
        return <div>{real}</div>;
      }

      export type Unused = typeof TypeOnlyState;
    `,
  });

  const metrics = await collectFrontendMetrics(root);
  assert.deepEqual(metrics.frontend_component_use_state, {
    "clients/admin-web/src/Edge.tsx#Host": 1,
    "clients/admin-web/src/Edge.tsx#Host.Row": 1,
    "clients/admin-web/src/Edge.tsx#Host.Row#2": 2,
    "clients/admin-web/src/Edge.tsx#LocalShadow": 1,
  });
});

test("CLI exits non-zero with clear stderr on unknown option or missing dependency", (t) => {
  const root = makeFixture(t, {
    "clients/mini-program/app.wxss": ".a {}\n",
  });

  const badFlag = spawnSync(process.execPath, [COLLECTOR_PATH, "--unknown-flag"], {
    encoding: "utf8",
  });
  assert.notEqual(badFlag.status, 0);
  assert.match(badFlag.stderr, /Unknown option/);

  const missingDep = spawnSync(process.execPath, [COLLECTOR_PATH, "--root", root], {
    encoding: "utf8",
    env: { ...process.env, FE_READABILITY_TYPESCRIPT: "__missing_typescript__" },
  });
  assert.notEqual(missingDep.status, 0);
  assert.match(missingDep.stderr, /TypeScript AST runtime dependency missing/);
});
