import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const admin = createRequire(new URL("../package.json", import.meta.url));
const { runnerImport } = await import(pathToFileURL(admin.resolve("vite")));
const { module: domainLabels } = await runnerImport(
  fileURLToPath(new URL("../src/constants/domainLabels.ts", import.meta.url)),
  { configFile: false },
);
const { parseShanghaiInputTime } = domainLabels;

test("reconciliation prefill and submission use the Shanghai reporting day", () => {
  const start = parseShanghaiInputTime("2026-11-15T00:00");
  const end = parseShanghaiInputTime("2026-11-16T00:00");
  assert.equal(new Date(start).toISOString(), "2026-11-14T16:00:00.000Z");
  assert.equal(new Date(end).toISOString(), "2026-11-15T16:00:00.000Z");
  assert.equal(end - start, 86_400_000);
  assert.ok(Number.isNaN(parseShanghaiInputTime("")));
});
