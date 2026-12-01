import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const tests = [
  "pr-fe-01-web-invariants.test.mjs",
  "pr-fe-02-pagination-invariants.test.mjs",
];

for (const name of tests) {
  const testFile = new URL(`../../../verification/js/${name}`, import.meta.url);
  await runnerImport(fileURLToPath(testFile), { configFile: false });
}
