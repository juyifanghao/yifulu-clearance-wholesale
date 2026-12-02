/* 使用真实客户端JS与Mock微信容器验证契约。不是微信开发者工具或浏览器真机测试。 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");
const harness = require("./client-checks/harness.cjs");

const checkModules = [
  require("./client-checks/mini-core.cjs"),
  require("./client-checks/mini-trade-and-catalog.cjs"),
  require("./client-checks/pickup-and-web-hygiene.cjs"),
  require("./client-checks/governance-and-supply.cjs"),
  require("./client-checks/storefront-and-architecture.cjs"),
  require("./client-checks/release-gates-and-receipt.cjs"),
];

(async () => {
  const { test, getSummary } = harness.createRunner();
  const ctx = {
    test,
    assert,
    fs,
    path,
    vm,
    root: harness.root,
    mini: harness.mini,
    webSrcRoot: harness.webSrcRoot,
    assertWebErrorMapping: harness.assertWebErrorMapping,
    listWebDirFiles: harness.listWebDirFiles,
    readWebBundle: harness.readWebBundle,
    loadModule: harness.loadModule,
    mockApi: harness.mockApi,
    createScopedTimers: harness.createScopedTimers,
    createMiniResolver: harness.createMiniResolver,
    mockPage: harness.mockPage,
  };

  for (const mod of checkModules) {
    await mod.registerChecks(ctx);
  }

  const result = getSummary();
  const resultsDir = path.join(harness.root, "verification/results");
  fs.mkdirSync(resultsDir, { recursive: true });
  fs.writeFileSync(
    path.join(resultsDir, "client-summary.json"),
    JSON.stringify(result, null, 2),
  );
  console.log("RESULT passed=" + result.passed + " failed=" + result.failed);
  process.exitCode = result.failed ? 1 : 0;
})();
