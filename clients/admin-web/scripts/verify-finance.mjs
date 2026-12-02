import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

for (const name of ["dashboard-sales", "reconciliation-window"]) {
  const testFile = new URL(`../../../verification/js/${name}.test.mjs`, import.meta.url);
  await runnerImport(fileURLToPath(testFile), { configFile: false });
}

execFileSync(
  process.execPath,
  [
    "--test",
    fileURLToPath(new URL("../../../verification/js/fe-finance-merchant.test.mjs", import.meta.url)),
    fileURLToPath(new URL("../../../verification/js/fe-platform-dashboard-honesty-148-149-150.test.mjs", import.meta.url)),
  ],
  { stdio: "inherit" },
);
