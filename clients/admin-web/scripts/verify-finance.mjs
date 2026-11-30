import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

for (const name of ["dashboard-sales", "reconciliation-window"]) {
  const testFile = new URL(`../../../verification/js/${name}.test.mjs`, import.meta.url);
  await runnerImport(fileURLToPath(testFile), { configFile: false });
}
