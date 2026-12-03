#!/usr/bin/env node
"use strict";
/**
 * 易富路混合 B2B 多角色真实 Chrome 浏览器行为级 E2E 验收套件。
 *
 * 运行方式：
 *   node verification/js/live-behavioral-e2e.cjs --spawn
 *   node verification/js/live-behavioral-e2e.cjs --spring-mysql
 *
 * 说明：
 * - --spawn：自启动独立临时目录的真实 LocalServer 宿主（非 Mock 接口），挂载已构建的 static/console 产物。
 * - --spring-mysql：创建独立 yifulu_e2e_<hex>_test 临时库，启动真实打包产物 market-app-*.jar（Spring Boot + HikariCP + Flyway + MySQL 8 + AES-256-GCM PII 信封加密），并在 finally 中销毁进程与临时测试库。
 * - 使用真实无头 Chrome 浏览器驱动买家商城、商家工作台、代发供应商门户、平台与财务后台完成跨角色端到端业务闭环。
 * - 输出结构化结果至独立文件（互不覆盖测试证据）：
 *     --spawn        -> verification/results/browser-e2e-summary.json
 *     --spring-mysql -> verification/results/browser-spring-mysql-e2e-summary.json
 */

const assert = require("node:assert");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const { BrowserRun, describeFailure } = require("./browser-run.cjs");
const path = require("node:path");
const { execSync, spawn, spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "../..");
const RESULTS_DIR = path.join(ROOT, "verification/results");
const STARTED_AT = new Date().toISOString();
function gitHead() {
  try {
    return execSync("git rev-parse HEAD", { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}
function gitDirty() {
  try {
    return execSync("git status --porcelain", { cwd: ROOT, encoding: "utf8" }).trim() !== "";
  } catch {
    return false;
  }
}
const SPAWN_SUMMARY_FILE = path.join(RESULTS_DIR, "browser-e2e-summary.json");
const SPRING_MYSQL_SUMMARY_FILE = path.join(
  RESULTS_DIR,
  "browser-spring-mysql-e2e-summary.json",
);

const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII=";
const MINIMAL_PDF_B64 = Buffer.from(
  "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n",
  "utf8",
).toString("base64");

function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_MODULE_PATH,
    path.join(ROOT, "clients/admin-web/node_modules/playwright-core"),
    "playwright-core",
    "playwright",
    "C:\\Users\\Profe\\.cache\\codex-runtimes\\codex-primary-runtime\\dependencies\\node\\node_modules\\playwright",
  ].filter(Boolean);

  for (const modPath of candidates) {
    try {
      return require(modPath);
    } catch {
      // Try next candidate
    }
  }
  throw new Error(
    "未找到 playwright-core / playwright 模块，请先在 clients/admin-web 执行 npm ci",
  );
}

function resolveChromeExecutable() {
  if (
    process.env.CHROME_EXECUTABLE_PATH &&
    fs.existsSync(process.env.CHROME_EXECUTABLE_PATH)
  ) {
    return process.env.CHROME_EXECUTABLE_PATH;
  }
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
        ]
      : process.platform === "darwin"
        ? [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
          ]
        : [
            "/usr/bin/google-chrome",
            "/usr/bin/google-chrome-stable",
            "/usr/bin/chromium-browser",
            "/usr/bin/chromium",
          ];
  for (const exe of candidates) {
    if (fs.existsSync(exe)) return exe;
  }
  return undefined;
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function newestMtimeMs(dir, extFilter) {
  let max = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      max = Math.max(max, newestMtimeMs(full, extFilter));
    } else if (!extFilter || extFilter(full)) {
      max = Math.max(max, fs.statSync(full).mtimeMs);
    }
  }
  return max;
}

function ensureConsoleBuilt() {
  const consoleIndex = path.join(
    ROOT,
    "market-app/src/main/resources/static/console/index.html",
  );
  const newestWeb = newestMtimeMs(
    path.join(ROOT, "clients/admin-web/src"),
    (f) => /\.[jt]sx?$|\.css$/.test(f),
  );
  if (
    !fs.existsSync(consoleIndex) ||
    fs.statSync(consoleIndex).mtimeMs < newestWeb
  ) {
    const py = process.platform === "win32" ? "python" : "python3";
    const r = spawnSync(
      py,
      [path.join(ROOT, "tools/build_console.py"), "--skip-install"],
      { cwd: ROOT, stdio: "inherit" },
    );
    if (r.status !== 0) {
      throw new Error("构建前端 static/console 失败 (tools/build_console.py)");
    }
  }
}

function ensureBuiltArtifacts() {
  const localServerClass = path.join(
    ROOT,
    ".build/com/yifulu/market/app/LocalServer.class",
  );
  const newestJava = Math.max(
    newestMtimeMs(path.join(ROOT, "market-domain/src/main/java"), (f) => f.endsWith(".java")),
    newestMtimeMs(path.join(ROOT, "market-case/src/main/java"), (f) => f.endsWith(".java")),
    newestMtimeMs(path.join(ROOT, "market-infrastructure/src/main/java"), (f) => f.endsWith(".java")),
    newestMtimeMs(path.join(ROOT, "market-trigger/src/main/java"), (f) => f.endsWith(".java")),
    newestMtimeMs(path.join(ROOT, "market-app/src/main/java/com/yifulu/market/app"), (f) => f.endsWith(".java")),
  );
  if (
    !fs.existsSync(localServerClass) ||
    fs.statSync(localServerClass).mtimeMs < newestJava
  ) {
    const py = process.platform === "win32" ? "python" : "python3";
    const r = spawnSync(py, [path.join(ROOT, "tools/verify.py")], {
      cwd: ROOT,
      stdio: "inherit",
    });
    if (r.status !== 0) {
      throw new Error("编译后端 .build 失败 (tools/verify.py)");
    }
  }
  ensureConsoleBuilt();
}

function resolveSpringFatJar() {
  const targetDir = path.join(ROOT, "market-app/target");
  if (!fs.existsSync(targetDir)) {
    throw new Error(
      "未找到 market-app/target，请先执行 mvn package -DskipTests 构建 Spring Boot fat-jar",
    );
  }
  const candidates = fs
    .readdirSync(targetDir)
    .filter(
      (name) =>
        name.startsWith("market-app-") &&
        name.endsWith(".jar") &&
        !name.endsWith("-sources.jar") &&
        !name.endsWith("-javadoc.jar"),
    )
    .map((name) => path.join(targetDir, name))
    .filter((full) => fs.statSync(full).size > 1_000_000);
  if (candidates.length === 0) {
    throw new Error(
      "未找到可执行的 market-app-*.jar（>1MB），请先执行 mvn package -DskipTests",
    );
  }
  candidates.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return candidates[0];
}

function prepareMysqlSchemaHelper(tempRoot, fatJarPath) {
  const py = process.platform === "win32" ? "python" : "python3";
  const driverJar = path.join(tempRoot, "mysql-connector-j.jar");
  const extractScript = [
    "import pathlib, sys, zipfile",
    "jar_path, out_path = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])",
    "with zipfile.ZipFile(jar_path, 'r') as zf:",
    "    matches = [m for m in zf.namelist() if m.startswith('BOOT-INF/lib/mysql-connector-j-') and m.endswith('.jar')]",
    "    if not matches: raise SystemExit('mysql-connector-j not found in fat-jar')",
    "    out_path.write_bytes(zf.read(matches[0]))",
  ].join("\n");
  const extRes = spawnSync(py, ["-c", extractScript, fatJarPath, driverJar], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (extRes.status !== 0) {
    throw new Error(
      `从 fat-jar 提取 mysql-connector-j 失败: ${extRes.stderr || extRes.stdout}`,
    );
  }

  const helperJava = path.join(tempRoot, "E2eMysqlSchemaAdmin.java");
  fs.writeFileSync(
    helperJava,
    [
      "import java.sql.Connection;",
      "import java.sql.DriverManager;",
      "import java.sql.PreparedStatement;",
      "import java.sql.ResultSet;",
      "import java.sql.Statement;",
      "public final class E2eMysqlSchemaAdmin {",
      "  public static void main(String[] args) throws Exception {",
      "    String action = args[0];",
      "    String schema = args[1];",
      '    if (!schema.matches("^yifulu_e2e_[0-9a-f]{12}_test$")) {',
      '      throw new IllegalArgumentException("Unsafe E2E schema name: " + schema);',
      "    }",
      '    String url = System.getenv("E2E_ADMIN_JDBC_URL");',
      '    String user = System.getenv("E2E_ADMIN_DB_USER");',
      '    String pass = System.getenv("E2E_ADMIN_DB_PASSWORD");',
      '    Class.forName("com.mysql.cj.jdbc.Driver");',
      '    try (Connection conn = DriverManager.getConnection(url, user, pass == null ? "" : pass);',
      "         Statement st = conn.createStatement()) {",
      '      if ("create".equals(action)) {',
      '        st.execute("CREATE DATABASE `" + schema + "` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");',
      '      } else if ("drop".equals(action)) {',
      '        st.execute("DROP DATABASE IF EXISTS `" + schema + "`");',
      '        try (PreparedStatement ps = conn.prepareStatement("SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?")) {',
      "          ps.setString(1, schema);",
      "          try (ResultSet rs = ps.executeQuery()) {",
      "            rs.next();",
      "            if (rs.getInt(1) != 0) {",
      '              throw new IllegalStateException("Failed to drop temporary schema: " + schema);',
      "            }",
      "          }",
      "        }",
      "      } else {",
      '        throw new IllegalArgumentException("Unknown action: " + action);',
      "      }",
      "    }",
      "  }",
      "}",
    ].join("\n"),
    "utf8",
  );

  function execSchemaAction(action, schemaName, jdbcUrl, dbUser, dbPassword) {
    const res = spawnSync(
      "java",
      ["-Dfile.encoding=UTF-8", "-cp", driverJar, helperJava, action, schemaName],
      {
        cwd: tempRoot,
        env: {
          ...process.env,
          E2E_ADMIN_JDBC_URL: jdbcUrl,
          E2E_ADMIN_DB_USER: dbUser,
          E2E_ADMIN_DB_PASSWORD: dbPassword ?? "",
        },
        encoding: "utf8",
      },
    );
    if (res.status !== 0) {
      throw new Error(
        `MySQL schema ${action} (${schemaName}) failed: ${res.stderr || res.stdout}`,
      );
    }
  }

  return { execSchemaAction };
}

function httpJson(baseUrl, method, urlPath, body, token, idemKey) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, baseUrl);
    const payload =
      body !== undefined ? Buffer.from(JSON.stringify(body), "utf8") : null;
    const headers = { Accept: "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (idemKey) headers["Idempotency-Key"] = idemKey;
    if (payload) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = String(payload.length);
    }
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method,
        headers,
        timeout: 12000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let parsed = raw;
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch {
            // keep raw text
          }
          resolve({
            status: res.statusCode || 0,
            body: parsed && typeof parsed === "object" && "data" in parsed ? parsed.data : parsed,
            raw: parsed,
          });
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy(new Error(`HTTP timeout: ${method} ${urlPath}`));
    });
    if (payload) req.write(payload);
    req.end();
  });
}

async function apiReq(baseUrl, method, urlPath, body, token, expected = 200) {
  const res = await httpJson(
    baseUrl,
    method,
    urlPath,
    body,
    token,
    method === "POST" ? crypto.randomUUID() : undefined,
  );
  if (res.status !== expected) {
    throw new Error(
      `${method} ${urlPath} expected ${expected}, got ${res.status}: ${JSON.stringify(res.raw)}`,
    );
  }
  return res.body;
}

async function apiCmd(baseUrl, name, payload, token, expected = 200) {
  return apiReq(
    baseUrl,
    "POST",
    `/api/commands/${name}`,
    payload,
    token,
    expected,
  );
}

async function payOrderViaSimulator(baseUrl, orderId, buyerToken) {
  const pay = await apiCmd(
    baseUrl,
    "payment.create",
    { orderId, channel: "WECHAT" },
    buyerToken,
  );
  await apiReq(
    baseUrl,
    "POST",
    "/api/wechat/prepay",
    { paymentId: pay.id },
    buyerToken,
  );
  await apiReq(
    baseUrl,
    "POST",
    "/api/wechat/simulator/pay",
    { paymentId: pay.id, outcome: "SUCCESS" },
    buyerToken,
  );
  return pay;
}

async function startSpawnedServer(run) {
  const port = await findFreePort();
  if (run.interrupted) throw Error("Parent stopped the run");
  run.allocate("yifulu-browser-e2e-", "server.log");
  const dataDir = path.join(run.tempRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const adminLogin = "e2e_admin";
  const adminPassword = `Adm_${crypto.randomBytes(12).toString("hex")}!9`;
  const baseUrl = `http://127.0.0.1:${port}`;

  const env = {
    ...process.env,
    PORT: String(port),
    BIND_HOST: "127.0.0.1",
    STORE_BACKEND: "file",
    DATA_DIR: dataDir,
    WEB_DIR: path.join(ROOT, "market-app/src/main/resources/static"),
    PICKUP_SECRET: crypto.randomBytes(32).toString("hex"),
    BOOTSTRAP_ADMIN_LOGIN: adminLogin,
    BOOTSTRAP_ADMIN_PASSWORD: adminPassword,
    LIVE_MODE: "false",
    TEST_PAYMENTS_ENABLED: "true",
    BANK_TRANSFER_ENABLED: "true",
    WECHAT_PAY_ENABLED: "false",
    WECHAT_PAY_SIMULATOR_ENABLED: "true",
    WECHAT_SHIPPING_SIMULATOR_ENABLED: "true",
    LOGISTICS_TRACKING_PROVIDER: "SIMULATOR",
    WAYBILL_PROVIDER: "SIMULATOR",
    ALLOWED_CATEGORIES:
      "GENERAL,HARDWARE,APPAREL,OFFICE,PACKAGING,EQUIPMENT,DISPLAY",
    WECHAT_MCH_ID: "",
    WECHAT_PAY_ACCOUNTS_FILE: "",
    FUNDS_APPROVAL_REF: "",
    WECHAT_APP_ID: "",
    WECHAT_APP_SECRET: "",
  };

  const proc = spawn(
    "java",
    [
      "-Dfile.encoding=UTF-8",
      "-Dsun.stdout.encoding=UTF-8",
      "-Dsun.stderr.encoding=UTF-8",
      "-cp",
      path.join(ROOT, ".build"),
      "com.yifulu.market.app.LocalServer",
    ],
    {
      cwd: ROOT,
      env,
      stdio: ["ignore", run.logFd, run.logFd],
    },
  );

  run.watchJava(proc, port);
  for (let i = 0; i < 160; i++) {
    if (run.interrupted || run.spawnError || proc.exitCode !== null || proc.signalCode !== null) {
      throw Error("LocalServer exited before readiness");
    }
    try {
      const health = await httpJson(baseUrl, "GET", "/api/health");
      if (health.status === 200 && health.body && health.body.status === "UP") {
        return { baseUrl, adminLogin, adminPassword };
      }
    } catch {
      // wait
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error("LocalServer /api/health readiness timed out");
}

async function startSpringMysqlServer(run) {
  const allow = process.env.ALLOW_TEST_DATABASE;
  const baseJdbcUrl = (process.env.MYSQL_TEST_URL || "").trim();
  const mysqlUser = (process.env.MYSQL_TEST_USER || "").trim();
  const mysqlPassword = process.env.MYSQL_TEST_PASSWORD ?? "";

  const jdbcMatch = baseJdbcUrl.match(
    /^(jdbc:mysql:\/\/([^/:?]+)(?::(\d+))?\/)([^?]+)(\?.*)?$/,
  );
  if (
    allow !== "true" ||
    !jdbcMatch ||
    !jdbcMatch[4].endsWith("_test") ||
    !mysqlUser
  ) {
    throw new Error(
      "使用 --spring-mysql 必须设置 ALLOW_TEST_DATABASE=true、指向 *_test 库的 MYSQL_TEST_URL，以及 MYSQL_TEST_USER / MYSQL_TEST_PASSWORD",
    );
  }

  ensureConsoleBuilt();
  const fatJar = resolveSpringFatJar();
  const jdbcPrefix = jdbcMatch[1];
  const querySuffix =
    jdbcMatch[5] ||
    "?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC";
  const tempSchema = `yifulu_e2e_${crypto.randomBytes(6).toString("hex")}_test`;
  const targetJdbcUrl = `${jdbcPrefix}${tempSchema}${querySuffix}`;

  const port = await findFreePort();
  if (run.interrupted) throw Error("Parent stopped the run");
  run.allocate("yifulu-spring-mysql-e2e-", "spring-server.log");
  const tempRoot = run.tempRoot;
  const dataDir = path.join(tempRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const schemaHelper = prepareMysqlSchemaHelper(tempRoot, fatJar);
  schemaHelper.execSchemaAction("create", tempSchema, baseJdbcUrl, mysqlUser, mysqlPassword);
  run.mark("schema-created", { schema: tempSchema });
  run.dropSchema = () => schemaHelper.execSchemaAction("drop", tempSchema, baseJdbcUrl, mysqlUser, mysqlPassword);

  const adminLogin = "e2e_spring_admin";
  const adminPassword = `Adm_${crypto.randomBytes(12).toString("hex")}!9`;
  const baseUrl = `http://127.0.0.1:${port}`;
  const staticUri = path
    .join(ROOT, "market-app/src/main/resources/static")
    .replace(/\\/g, "/");

  const env = {
    ...process.env,
    PORT: String(port),
    STORE_BACKEND: "mysql",
    JDBC_URL: targetJdbcUrl,
    DB_USER: mysqlUser,
    DB_PASSWORD: mysqlPassword,
    FLYWAY_ENABLED: "true",
    DATA_DIR: dataDir,
    DISK_MIN_FREE_BYTES: "1024",
    PICKUP_SECRET: crypto.randomBytes(32).toString("hex"),
    PII_KEYS: `k1:${crypto.randomBytes(32).toString("hex")}`,
    PII_ACTIVE_KEY_ID: "k1",
    PII_ALLOW_PLAINTEXT_READ: "false",
    BOOTSTRAP_ADMIN_LOGIN: adminLogin,
    BOOTSTRAP_ADMIN_PASSWORD: adminPassword,
    LIVE_MODE: "false",
    TEST_PAYMENTS_ENABLED: "true",
    BANK_TRANSFER_ENABLED: "true",
    WECHAT_PAY_ENABLED: "false",
    WECHAT_PAY_SIMULATOR_ENABLED: "true",
    WECHAT_SHIPPING_SIMULATOR_ENABLED: "true",
    LOGISTICS_TRACKING_PROVIDER: "SIMULATOR",
    WAYBILL_PROVIDER: "SIMULATOR",
    ALLOWED_CATEGORIES:
      "GENERAL,HARDWARE,APPAREL,OFFICE,PACKAGING,EQUIPMENT,DISPLAY",
    ENABLED_SCENES: "CLEARANCE,WHOLESALE",
    ALLOWED_SELLER_TYPES: "SELF_OPERATED,FACTORY,MERCHANT",
    PC_STOREFRONT_ENABLED: "true",
    WECHAT_MCH_ID: "",
    WECHAT_PAY_ACCOUNTS_FILE: "",
    FUNDS_APPROVAL_REF: "",
    CATEGORY_APPROVAL_REF: "",
    WECHAT_APP_ID: "",
    WECHAT_APP_SECRET: "",
  };

  const proc = spawn(
    "java",
    [
      "-Dfile.encoding=UTF-8",
      "-Dsun.stdout.encoding=UTF-8",
      "-Dsun.stderr.encoding=UTF-8",
      "-jar",
      fatJar,
      `--spring.web.resources.static-locations=file:///${staticUri.replace(/^\/+/, "")}/,classpath:/static/`,
    ],
    {
      cwd: tempRoot,
      env,
      stdio: ["ignore", run.logFd, run.logFd],
    },
  );

  run.watchJava(proc, port);
  for (let i = 0; i < 300; i++) {
    if (run.interrupted || run.spawnError || proc.exitCode !== null || proc.signalCode !== null) {
      throw Error("Spring Boot fat-jar exited before readiness");
    }
    try {
      const health = await httpJson(baseUrl, "GET", "/api/health");
      const ready = await httpJson(
        baseUrl,
        "GET",
        "/actuator/health/readiness",
      );
      if (
        health.status === 200 &&
        health.body &&
        health.body.status === "UP" &&
        health.body.storageStatus === "UP" &&
        ready.status === 200 &&
        ready.raw &&
        ready.raw.status === "UP"
      ) {
        return {
          baseUrl,
          adminLogin,
          adminPassword,
          tempSchema,
          fatJar: path.basename(fatJar),
        };
      }
    } catch {
      // wait
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw Error("Spring Boot + MySQL /api/health & /actuator/health/readiness timed out");
}

async function createAuthedContext(browser, token) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 920 },
    acceptDownloads: true,
  });
  if (token) {
    await ctx.addInitScript((tok) => {
      window.sessionStorage.setItem("yifulu.market.console.token", tok);
    }, token);
  }
  return ctx;
}

async function seedMultiRoleFixture(baseUrl, adminLogin, adminPassword) {
  const adminSess = await apiReq(baseUrl, "POST", "/api/auth/login", {
    login: adminLogin,
    password: adminPassword,
  });
  const adminToken = adminSess.token;

  for (const [code, name] of [
    ["GENERAL", "日用百货"],
    ["PACKAGING", "包装耗材"],
    ["HARDWARE", "五金工具"],
    ["OFFICE", "办公文具"],
    ["EQUIPMENT", "商用设备"],
  ]) {
    await apiCmd(
      baseUrl,
      "category.save",
      {
        code,
        name,
        parentCode: "",
        scenes: ["WHOLESALE", "CLEARANCE"],
        sortOrder: 10,
        enabled: true,
      },
      adminToken,
    );
  }

  const mkUser = async (prefix) => {
    const password = `Pw_${crypto.randomBytes(10).toString("hex")}!8`;
    const login = `${prefix}_${crypto.randomBytes(3).toString("hex")}`;
    const reg = await apiReq(baseUrl, "POST", "/api/auth/register", {
      login,
      password,
    });
    return { ...reg, login, password };
  };

  const reviewer = await mkUser("reviewer");
  const finance = await mkUser("finance");
  const selfSeller = await mkUser("self_seller");
  const factorySeller = await mkUser("factory_seller");
  const supplierPortalUser = await mkUser("sup_portal");
  const buyer1 = await mkUser("buyer_one");
  const buyer2 = await mkUser("buyer_two");

  await apiCmd(
    baseUrl,
    "platform.roles",
    { userId: reviewer.userId, roles: ["REVIEWER"] },
    adminToken,
  );
  await apiCmd(
    baseUrl,
    "platform.roles",
    { userId: finance.userId, roles: ["FINANCE"] },
    adminToken,
  );

  const uploadImg = async (token, purpose = "PRODUCT") =>
    (
      await apiCmd(
        baseUrl,
        "evidence.upload",
        { mediaType: "image/png", base64: PNG_1X1, purpose },
        token,
      )
    ).id;

  // 1. Self-operated merchant (supports SHIP + PICKUP + SPECIAL VAT Invoice)
  const selfQual = await uploadImg(selfSeller.token, "QUALIFICATION");
  const selfMerchant = await apiCmd(
    baseUrl,
    "merchant.apply",
    {
      legalName: "浙江易富路自营供应链有限公司",
      qualificationRef: selfQual,
      categories: ["GENERAL", "PACKAGING", "OFFICE", "HARDWARE"],
    },
    selfSeller.token,
  );
  await apiCmd(
    baseUrl,
    "merchant.review",
    {
      merchantId: selfMerchant.id,
      approve: true,
      reason: "自营主体核验通过",
      payeeRef: "self-payee-01",
    },
    reviewer.token,
  );
  await apiCmd(
    baseUrl,
    "merchant.sellerType",
    {
      merchantId: selfMerchant.id,
      sellerType: "SELF_OPERATED",
      reason: "平台一期自营主体",
    },
    adminToken,
  );
  await apiCmd(
    baseUrl,
    "merchant.storefront",
    {
      merchantId: selfMerchant.id,
      shopName: "易富路自营旗舰仓",
      logoRef: "",
      intro: "平台自营源头直供，支持多规格混批与门店自提",
      servicePhone: "0571-88009900",
      pickupAddress: "杭州市萧山区自营中心仓1号门",
    },
    selfSeller.token,
  );
  const pickupPoint = await apiCmd(
    baseUrl,
    "merchant.pickupPointCreate",
    {
      merchantId: selfMerchant.id,
      name: "杭州萧山中心自提店",
      address: "杭州市萧山区通惠北路188号",
      contactPhone: "0571-88001111",
      businessHours: "08:30-19:30",
    },
    selfSeller.token,
  );

  // Two active dropship suppliers bound to supplierPortalUser (for cross-supplier async race test!)
  const supA = await apiCmd(
    baseUrl,
    "supplier.create",
    {
      merchantId: selfMerchant.id,
      name: "义乌一号纸品代发厂",
      contactName: "周厂长",
      contactPhone: "13800001111",
    },
    selfSeller.token,
  );
  await apiCmd(
    baseUrl,
    "supplier.setMembers",
    { supplierId: supA.id, memberUserIds: [supplierPortalUser.userId] },
    selfSeller.token,
  );
  const supB = await apiCmd(
    baseUrl,
    "supplier.create",
    {
      merchantId: selfMerchant.id,
      name: "宁波二号塑胶代发厂",
      contactName: "吴厂长",
      contactPhone: "13800002222",
    },
    selfSeller.token,
  );
  await apiCmd(
    baseUrl,
    "supplier.setMembers",
    { supplierId: supB.id, memberUserIds: [supplierPortalUser.userId] },
    selfSeller.token,
  );

  // 2. Third-party factory merchant
  const facQual = await uploadImg(factorySeller.token, "QUALIFICATION");
  const factoryMerchant = await apiCmd(
    baseUrl,
    "merchant.apply",
    {
      legalName: "佛山顺德源头五金制造有限公司",
      qualificationRef: facQual,
      categories: ["HARDWARE", "GENERAL"],
    },
    factorySeller.token,
  );
  await apiCmd(
    baseUrl,
    "merchant.review",
    {
      merchantId: factoryMerchant.id,
      approve: true,
      reason: "工厂资质核验通过",
      payeeRef: "fac-payee-01",
    },
    reviewer.token,
  );
  await apiCmd(
    baseUrl,
    "merchant.sellerType",
    {
      merchantId: factoryMerchant.id,
      sellerType: "FACTORY",
      reason: "认证源头工厂",
    },
    adminToken,
  );
  await apiCmd(
    baseUrl,
    "merchant.storefront",
    {
      merchantId: factoryMerchant.id,
      shopName: "顺德精工五金源头厂",
      logoRef: "",
      intro: "源头五金制造直发",
      servicePhone: "0757-66008800",
      pickupAddress: "",
    },
    factorySeller.token,
  );

  const selfImg = await uploadImg(selfSeller.token, "PRODUCT");
  const facImg = await uploadImg(factorySeller.token, "PRODUCT");

  const createApprovedWholesale = async ({
    merchantId,
    sellerToken,
    spuId,
    skuCode,
    title,
    category = "PACKAGING",
    priceCents = 2000,
    deliveryFeeCents = 800,
    deliveryMethods = ["SHIP", "PICKUP"],
    fulfillmentMode = "COMPANY_WAREHOUSE",
    supplierId = null,
    supplierSkuCode = null,
    supplierCostCents = null,
    specs = { 规格: skuCode },
    stock = 300,
  }) => {
    const created = await apiCmd(
      baseUrl,
      "wholesale.create",
      {
        merchantId,
        spuId,
        skuCode,
        title,
        category,
        unit: "箱",
        minOrderQty: 2,
        mixedGroupId: "",
        purchaseStep: 1,
        stock,
        tiers: [
          { threshold: 1, unitPriceCents: priceCents },
          { threshold: 20, unitPriceCents: Math.max(100, priceCents - 200) },
        ],
        deliveryMethods,
        deliveryFeeCents,
        description: `${title} 实拍现货供应`,
        images: [merchantId === selfMerchant.id ? selfImg : facImg],
        specs,
        fulfillmentMode,
        supplierId,
        supplierSkuCode,
        supplierCostCents,
      },
      sellerToken,
    );
    const approved = await apiCmd(
      baseUrl,
      "listing.review",
      {
        listingId: created.id,
        expectedContentVersion: created.contentVersion ?? created.version ?? 0,
        approve: true,
        reason: "审核通过",
      },
      reviewer.token,
    );
    return approved;
  };

  // Multi-SKU SPU under Self-Operated Merchant (SKU 1 + SKU 2)
  const spuMain = "spu_e2e_tape";
  const skuA = await createApprovedWholesale({
    merchantId: selfMerchant.id,
    sellerToken: selfSeller.token,
    spuId: spuMain,
    skuCode: "TAPE-48MM",
    title: "加厚高粘封箱胶带 48mm整箱",
    priceCents: 2000,
    specs: { 宽度: "48mm透明", 厚度: "52u" },
  });
  const skuB = await createApprovedWholesale({
    merchantId: selfMerchant.id,
    sellerToken: selfSeller.token,
    spuId: spuMain,
    skuCode: "TAPE-60MM",
    title: "加厚高粘封箱胶带 60mm整箱",
    priceCents: 2400,
    specs: { 宽度: "60mm米黄", 厚度: "52u" },
  });

  // Dedicated SKU for price-change re-confirmation test
  const repriceSku = await createApprovedWholesale({
    merchantId: selfMerchant.id,
    sellerToken: selfSeller.token,
    spuId: "spu_e2e_reprice",
    skuCode: "BOX-K5",
    title: "五层特硬瓦楞周转纸箱 60x40x40",
    priceCents: 2000,
    deliveryFeeCents: 600,
    specs: { 尺寸: "60x40x40cm", 材质: "K5K五层" },
  });

  // Dropship SKUs for Supplier A & Supplier B
  const dropSkuA = await createApprovedWholesale({
    merchantId: selfMerchant.id,
    sellerToken: selfSeller.token,
    spuId: "spu_e2e_drop_a",
    skuCode: "DROP-TISSUE-A",
    title: "源头厂家直发大盘擦手纸 A款",
    category: "GENERAL",
    priceCents: 3500,
    deliveryFeeCents: 0,
    deliveryMethods: ["SHIP"],
    fulfillmentMode: "SUPPLIER_DROPSHIP",
    supplierId: supA.id,
    supplierSkuCode: "YW-A-01",
    supplierCostCents: 2600,
    specs: { 规格: "12卷装代发A" },
  });
  const dropSkuB = await createApprovedWholesale({
    merchantId: selfMerchant.id,
    sellerToken: selfSeller.token,
    spuId: "spu_e2e_drop_b",
    skuCode: "DROP-BIN-B",
    title: "宁波厂家直发加厚分类垃圾桶 B款",
    category: "GENERAL",
    priceCents: 4200,
    deliveryFeeCents: 0,
    deliveryMethods: ["SHIP"],
    fulfillmentMode: "SUPPLIER_DROPSHIP",
    supplierId: supB.id,
    supplierSkuCode: "NB-B-02",
    supplierCostCents: 3100,
    specs: { 规格: "60L带盖代发B" },
  });

  // Factory merchant SKU + 14 extra listings so total published listings >= 20 (proves N+1 elimination!)
  const factorySku = await createApprovedWholesale({
    merchantId: factoryMerchant.id,
    sellerToken: factorySeller.token,
    spuId: "spu_fac_wrench",
    skuCode: "WRENCH-10",
    title: "铬钒钢工业活口扳手 10寸整盒",
    category: "HARDWARE",
    priceCents: 5000,
    deliveryMethods: ["SHIP"],
    specs: { 尺寸: "10寸", 材质: "CR-V铬钒钢" },
  });

  for (let i = 1; i <= 14; i++) {
    await createApprovedWholesale({
      merchantId: selfMerchant.id,
      sellerToken: selfSeller.token,
      spuId: `spu_bulk_${i}`,
      skuCode: `BULK-SKU-${String(i).padStart(2, "0")}`,
      title: `仓储标准化耗材第${i}号专供箱`,
      category: "OFFICE",
      priceCents: 1500 + i * 100,
      specs: { 编号: `第${i}号` },
      stock: 100,
    });
  }

  // Create paid orders on dropSkuA and dropSkuB so both Supplier A and Supplier B have real dispatches!
  for (const dSku of [dropSkuA, dropSkuB]) {
    const q = await apiCmd(
      baseUrl,
      "checkout.preview",
      {
        selections: [{ listingId: dSku.id, quantity: 3 }],
        delivery: {
          method: "SHIP",
          receiver: "代发收货员",
          phone: "13900003333",
          address: "上海市松江区九亭镇物流园88号",
        },
      },
      buyer2.token,
    );
    const ord = await apiCmd(
      baseUrl,
      "order.place",
      { checkoutQuoteId: q.id },
      buyer2.token,
    );
    await payOrderViaSimulator(baseUrl, ord.id, buyer2.token);
  }

  return {
    adminToken,
    adminLogin,
    adminPassword,
    reviewer,
    finance,
    selfSeller,
    factorySeller,
    supplierPortalUser,
    buyer1,
    buyer2,
    selfMerchant,
    factoryMerchant,
    pickupPoint,
    supA,
    supB,
    skuA,
    skuB,
    repriceSku,
    dropSkuA,
    dropSkuB,
    factorySku,
  };
}

async function main() {
  const useSpawn = process.argv.includes("--spawn");
  const useSpringMysql = process.argv.includes("--spring-mysql");
  if ((useSpawn ? 1 : 0) + (useSpringMysql ? 1 : 0) !== 1) {
    console.error(
      "Usage: node verification/js/live-behavioral-e2e.cjs <--spawn | --spring-mysql>",
    );
    process.exit(2);
  }

  const run = new BrowserRun(useSpringMysql ? "spring-mysql" : "spawn", RESULTS_DIR,
    process.argv.includes("--supervised") ? process.env.BROWSER_SUPERVISOR_ID : undefined);
  if (process.argv.includes("--supervised")) {
    // The Failsafe parent owns this pipe. EOF means deadline or parent death.
    process.stdin.once("end", async () => {
      run.interrupted = true;
      await run.failure("supervisor-closed");
      try { await run.cleanup(); } finally { process.exit(1); }
    });
    process.stdin.resume();
  }

  let server = null;
  let browser = null;
  const checks = [];
  let passed = 0;
  let failed = 0;

  async function runCase(id, name, fn) {
    if (run.interrupted) throw Error("Parent stopped the run");
    await run.beginCase(id);
    const startedAt = Date.now();
    try {
      const evidence = await fn();
      passed++;
      checks.push({
        id,
        name,
        result: "PASS",
        durationMs: Date.now() - startedAt,
        evidence: evidence || {},
      });
      console.log(`PASS ${id} ${name}`);
    } catch (err) {
      failed++;
      await run.failure("case-failed", err);
      const message = JSON.stringify(describeFailure(err));
      checks.push({
        id,
        name,
        result: "FAIL",
        durationMs: Date.now() - startedAt,
        error: message,
      });
      console.error(`FAIL ${id} ${name}\n${message}`);
    }
  }

  try {
    if (useSpawn) ensureBuiltArtifacts();
    const { chromium } = loadPlaywright();
    const executablePath = resolveChromeExecutable();
    server = useSpringMysql
      ? await startSpringMysqlServer(run)
      : await startSpawnedServer(run);
    if (run.interrupted) throw Error("Parent stopped the run");
    run.mark("server-ready");
    run.launching = chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      headless: true,
    }).then(connected => run.watchBrowser(connected));
    browser = await run.launching;
    run.mark("fixture-start");
    const fx = await seedMultiRoleFixture(
      server.baseUrl,
      server.adminLogin,
      server.adminPassword,
    );

    // =========================================================================
    // B001: Multi-SKU Atomic Batch Cart Rollback & Recovery
    // =========================================================================
    await runCase(
      "B001",
      "多规格原子批量加购：任一规格失效整批回滚（0部分写入）、保留输入且恢复后单次请求精确入车",
      async () => {
        const ctx = await createAuthedContext(browser, fx.buyer1.token);
        const page = await ctx.newPage();
        const batchCalls = [];
        const legacyLoopCalls = [];
        page.on("request", (req) => {
          if (req.url().endsWith("/api/commands/cart.batchChange")) {
            batchCalls.push(req.postDataJSON());
          }
          if (req.url().endsWith("/api/commands/cart.change")) {
            legacyLoopCalls.push(req.url());
          }
        });

        await page.goto(
          `${server.baseUrl}/console/#market/product/${encodeURIComponent(fx.skuA.id)}`,
          { waitUntil: "networkidle" },
        );
        await page.locator(".sf-sku-matrix-table").waitFor({ timeout: 10000 });

        const inputs = page.locator('.sf-sku-matrix-table input[type="number"]');
        assert.strictEqual(await inputs.count(), 2, "应展示同SPU下2个规格输入行");
        await inputs.nth(0).fill("3");
        await inputs.nth(0).blur();
        await inputs.nth(1).fill("4");
        await inputs.nth(1).blur();

        // Suspend SKU B on server AFTER buyer opened matrix, right before clicking Add to Cart
        await apiCmd(
          server.baseUrl,
          "listing.suspend",
          { listingId: fx.skuB.id, reason: "临时盘点下架" },
          fx.selfSeller.token,
        );

        const [failBatchResp] = await Promise.all([
          page.waitForResponse(
            (r) =>
              r.request().method() === "POST" &&
              new URL(r.url()).pathname === "/api/commands/cart.batchChange",
            { timeout: 12000 },
          ),
          page.getByRole("button", { name: "加入进货单" }).click(),
        ]);
        assert.ok(
          failBatchResp.status() >= 400,
          `规格B下架时 cart.batchChange 应返回失败状态，实际: ${failBatchResp.status()}`,
        );
        await page
          .locator(".sf-inline-alert")
          .first()
          .waitFor({ state: "visible", timeout: 8000 });
        await page
          .getByRole("button", { name: "加入进货单" })
          .waitFor({ state: "visible", timeout: 8000 });

        const cartAfterFail = await apiReq(
          server.baseUrl,
          "GET",
          "/api/cart",
          undefined,
          fx.buyer1.token,
        );
        assert.strictEqual(
          (cartAfterFail.items || []).length,
          0,
          "规格B下架时批量加购必须整批原子回滚，规格A不得半成功写入进货车",
        );
        assert.strictEqual(batchCalls.length, 1, "应只发送1次 cart.batchChange");
        assert.strictEqual(legacyLoopCalls.length, 0, "严禁前端循环调用 cart.change");
        assert.strictEqual(await inputs.nth(0).inputValue(), "3", "失败后保留买家已填规格A数量");
        assert.strictEqual(await inputs.nth(1).inputValue(), "4", "失败后保留买家已填规格B数量");

        // Restore SKU B and re-click Add to Cart -> succeeds cleanly without doubling!
        const resubmitted = await apiCmd(
          server.baseUrl,
          "listing.resubmit",
          { listingId: fx.skuB.id },
          fx.selfSeller.token,
        );
        await apiCmd(
          server.baseUrl,
          "listing.review",
          {
            listingId: fx.skuB.id,
            expectedContentVersion: resubmitted.contentVersion,
            approve: true,
            reason: "恢复上架",
          },
          fx.reviewer.token,
        );

        const [okBatchResp] = await Promise.all([
          page.waitForResponse(
            (r) =>
              r.request().method() === "POST" &&
              new URL(r.url()).pathname === "/api/commands/cart.batchChange",
            { timeout: 12000 },
          ),
          page.getByRole("button", { name: "加入进货单" }).click(),
        ]);
        assert.strictEqual(okBatchResp.status(), 200);
        await page
          .locator(".sf-inline-alert")
          .first()
          .waitFor({ state: "detached", timeout: 8000 });
        await page
          .getByRole("button", { name: "加入进货单" })
          .waitFor({ state: "visible", timeout: 8000 });

        const cartAfterOk = await apiReq(
          server.baseUrl,
          "GET",
          "/api/cart",
          undefined,
          fx.buyer1.token,
        );
        const byId = Object.fromEntries(
          (cartAfterOk.items || []).map((it) => [it.listingId, it.quantity]),
        );
        assert.strictEqual(byId[fx.skuA.id], 3);
        assert.strictEqual(byId[fx.skuB.id], 4);
        await ctx.close();
        return { batchCallsCount: batchCalls.length, finalCartById: byId };
      },
    );

    // =========================================================================
    // B002: Atomic Post-Order Cart Deduction (fromCart=true) & Concurrent Delta Preservation
    // =========================================================================
    await runCase(
      "B002",
      "进货车结算事务内原子扣减：保留并发新增差额且不误删跨店铺未结算商品",
      async () => {
        // Reset buyer1 cart to: skuA=10 (selfMerchant) + factorySku=6 (factoryMerchant)
        const curCart = await apiReq(
          server.baseUrl,
          "GET",
          "/api/cart",
          undefined,
          fx.buyer1.token,
        );
        const resetItems = (curCart.items || []).map((it) => ({
          listingId: it.listingId,
          quantity: 0,
        }));
        if (resetItems.length > 0) {
          await apiCmd(
            server.baseUrl,
            "cart.batchChange",
            { items: resetItems },
            fx.buyer1.token,
          );
        }
        await apiCmd(
          server.baseUrl,
          "cart.batchChange",
          {
            items: [
              { listingId: fx.skuA.id, quantity: 10, selected: true },
              { listingId: fx.factorySku.id, quantity: 6, selected: true },
            ],
          },
          fx.buyer1.token,
        );

        const ctx = await createAuthedContext(browser, fx.buyer1.token);
        const page = await ctx.newPage();
        const previewPayloads = [];
        const postOrderCartDeleteCalls = [];
        let orderPlaced = false;
        page.on("request", (req) => {
          if (req.url().endsWith("/api/commands/checkout.preview")) {
            previewPayloads.push(req.postDataJSON());
          }
          if (req.url().endsWith("/api/commands/order.place")) {
            orderPlaced = true;
          }
          if (
            orderPlaced &&
            (req.url().endsWith("/api/commands/cart.change") ||
              req.url().endsWith("/api/commands/cart.batchChange"))
          ) {
            postOrderCartDeleteCalls.push(req.url());
          }
        });

        await page.goto(`${server.baseUrl}/console/#market`, {
          waitUntil: "networkidle",
        });
        await page.locator(".sf-cart-trigger, button:has-text('进货单')").first().click();
        await page.locator(".sf-cart-drawer").waitFor({ timeout: 8000 });

        // Settle the Self-Operated Merchant group (10 units of skuA)
        await page
          .locator(".sf-cart-group-card")
          .filter({ hasText: "封箱胶带" })
          .getByRole("button", { name: "去结算" })
          .click();

        const checkoutDialog = page.getByRole("dialog", { name: "确认订单" });
        await checkoutDialog.waitFor({ timeout: 8000 });
        await checkoutDialog.locator('input[placeholder*="姓名"], input').first().waitFor();

        // Fill receiver / phone / address if blank
        const textInputs = checkoutDialog.locator("input:not([type='radio']):not([type='checkbox']):not([type='file'])");
        if ((await textInputs.count()) >= 3) {
          await textInputs.nth(0).fill("张采购");
          await textInputs.nth(1).fill("13812345678");
          await textInputs.nth(2).fill("杭州市滨江区网商路699号");
          // Flush passive useEffect syncing contactRef.current before blur triggers preview
          await page.evaluate(
            () =>
              new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(resolve)),
              ),
          );
          await Promise.all([
            page.waitForResponse(
              (r) =>
                r.request().method() === "POST" &&
                new URL(r.url()).pathname === "/api/commands/checkout.preview",
              { timeout: 12000 },
            ),
            textInputs.nth(2).blur(),
          ]);
        }
        await checkoutDialog
          .getByRole("button", { name: "提交订单" })
          .waitFor({ state: "visible", timeout: 12000 });

        // Simulate a second browser tab adding +5 units to skuA (total 15 in cart) BEFORE Buyer clicks Submit Order!
        await apiCmd(
          server.baseUrl,
          "cart.batchChange",
          { items: [{ listingId: fx.skuA.id, delta: 5, selected: true }] },
          fx.buyer1.token,
        );

        await checkoutDialog.getByRole("button", { name: "提交订单" }).click();
        await page.getByRole("dialog", { name: "订单收银台" }).waitFor({ timeout: 10000 });

        assert(
          previewPayloads.some((p) => p && p.fromCart === true),
          "从进货单发起结算必须向后端传递 fromCart: true",
        );
        assert.strictEqual(
          postOrderCartDeleteCalls.length,
          0,
          "下单后前端严禁再循环发请求删车",
        );

        const cartAfterPlace = await apiReq(
          server.baseUrl,
          "GET",
          "/api/cart",
          undefined,
          fx.buyer1.token,
        );
        const qtyMap = Object.fromEntries(
          (cartAfterPlace.items || []).map((it) => [it.listingId, it.quantity]),
        );
        assert.strictEqual(
          qtyMap[fx.skuA.id],
          5,
          "并发新增 +5 件后下单 10 件，进货车应精确保留差额 15 - 10 = 5 件",
        );
        assert.strictEqual(
          qtyMap[fx.factorySku.id],
          6,
          "另一店铺未结算商品必须原样保留 6 件",
        );

        // Helper: reset cart, open CartDrawer -> click 去结算 -> wait for initial 10-unit quote ready
        const openStaleCartCheckout = async (initialItems) => {
          const cur = await apiReq(server.baseUrl, "GET", "/api/cart", undefined, fx.buyer1.token);
          const clears = (cur.items || []).map((it) => ({ listingId: it.listingId, quantity: 0 }));
          if (clears.length > 0) {
            await apiCmd(server.baseUrl, "cart.batchChange", { items: clears }, fx.buyer1.token);
          }
          await apiCmd(server.baseUrl, "cart.batchChange", { items: initialItems }, fx.buyer1.token);
          await page.reload({ waitUntil: "networkidle" });
          await page.locator(".sf-cart-trigger, button:has-text('进货单')").first().click();
          await page.locator(".sf-cart-drawer").waitFor({ timeout: 8000 });
          await page
            .locator(".sf-cart-group-card")
            .filter({ hasText: "封箱胶带" })
            .getByRole("button", { name: "去结算" })
            .click();
          const dlg = page.getByRole("dialog", { name: "确认订单" });
          await dlg.waitFor({ timeout: 8000 });
          await dlg.getByRole("button", { name: "提交订单" }).waitFor({ state: "visible", timeout: 12000 });
          return dlg;
        };

        // Issue #126 Case 1: Window B reduces 10 -> 5 while Window A stays on Confirm Order
        const dlgReduce = await openStaleCartCheckout([
          { listingId: fx.skuA.id, quantity: 10, selected: true },
          { listingId: fx.factorySku.id, quantity: 6, selected: false },
        ]);
        const ordersBeforeReduce = (
          await apiReq(server.baseUrl, "GET", "/api/query?view=orders&scope=buyer", undefined, fx.buyer1.token)
        ).items.length;
        const availBeforeReduce = (
          await apiReq(server.baseUrl, "GET", `/api/catalog/${encodeURIComponent(fx.skuA.id)}`)
        ).available;

        await apiCmd(
          server.baseUrl,
          "cart.batchChange",
          { items: [{ listingId: fx.skuA.id, quantity: 5, selected: true }] },
          fx.buyer1.token,
        );

        const [reducePlaceResp] = await Promise.all([
          page.waitForResponse(
            (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/commands/order.place",
            { timeout: 12000 },
          ),
          dlgReduce.getByRole("button", { name: "提交订单" }).click(),
        ]);
        assert.strictEqual(reducePlaceResp.status(), 409, "减量后旧结算页首次提交必须返回 409");
        assert.strictEqual((await reducePlaceResp.json()).code, "CART_CHANGED_REPREVIEW");

        const cartBanner = dlgReduce.locator(".sf-price-diff-banner");
        await cartBanner.waitFor({ timeout: 8000 });
        const cartBannerText = await cartBanner.innerText();
        assert(cartBannerText.includes("购物车已变更"), `应提示购物车已变更，实际: ${cartBannerText}`);
        assert(
          (await dlgReduce.locator(".sf-checkout-lines").innerText()).includes("× 5"),
          "商品明细应刷新为最新数量 5",
        );
        const ordersAfterFirstReduceClick = (
          await apiReq(server.baseUrl, "GET", "/api/query?view=orders&scope=buyer", undefined, fx.buyer1.token)
        ).items.length;
        assert.strictEqual(ordersAfterFirstReduceClick, ordersBeforeReduce, "首次点击不得创建订单");
        const availAfterFirstReduceClick = (
          await apiReq(server.baseUrl, "GET", `/api/catalog/${encodeURIComponent(fx.skuA.id)}`)
        ).available;
        assert.strictEqual(availAfterFirstReduceClick, availBeforeReduce, "首次点击不得预占库存");

        // 2nd explicit confirmation places order for 5 units (100 + 8 = 108 yuan)
        const [reconfirmedResp] = await Promise.all([
          page.waitForResponse(
            (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/commands/order.place",
            { timeout: 12000 },
          ),
          dlgReduce.getByRole("button", { name: "确认变更并提交" }).click(),
        ]);
        assert.strictEqual(reconfirmedResp.status(), 200);
        const reconfirmedOrderId = (await reconfirmedResp.json()).data.id;
        await page.getByRole("dialog", { name: "订单收银台" }).waitFor({ timeout: 10000 });

        const merchantReadback = await apiReq(
          server.baseUrl,
          "GET",
          `/api/resources/orders/${encodeURIComponent(reconfirmedOrderId)}`,
          undefined,
          fx.selfSeller.token,
        );
        assert.strictEqual(merchantReadback.lines[0].quantity, 5, "商家读回订单数量应为 5 件");
        assert.strictEqual(merchantReadback.goodsCents, 10000, "商家读回货款应为 100 元");
        assert.strictEqual(merchantReadback.freightCents, 800, "商家读回运费应为 8 元");
        assert.strictEqual(merchantReadback.totalCents, 10800, "商家读回应付总额应为 108 元");

        // Issue #126 Case 2: Window B removes item -> 1st click rejects & returns to CartDrawer
        const dlgRemove = await openStaleCartCheckout([
          { listingId: fx.skuA.id, quantity: 10, selected: true },
          { listingId: fx.factorySku.id, quantity: 6, selected: false },
        ]);
        const ordersBeforeRemove = (
          await apiReq(server.baseUrl, "GET", "/api/query?view=orders&scope=buyer", undefined, fx.buyer1.token)
        ).items.length;
        await apiCmd(
          server.baseUrl,
          "cart.batchChange",
          { items: [{ listingId: fx.skuA.id, quantity: 0 }] },
          fx.buyer1.token,
        );
        const [removePlaceResp] = await Promise.all([
          page.waitForResponse(
            (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/commands/order.place",
            { timeout: 12000 },
          ),
          dlgRemove.getByRole("button", { name: "提交订单" }).click(),
        ]);
        assert.strictEqual(removePlaceResp.status(), 409);
        assert.strictEqual((await removePlaceResp.json()).code, "CART_CHANGED_REPREVIEW");
        await page.locator(".sf-cart-drawer").waitFor({ state: "visible", timeout: 8000 });
        assert.strictEqual(
          (await apiReq(server.baseUrl, "GET", "/api/query?view=orders&scope=buyer", undefined, fx.buyer1.token)).items.length,
          ordersBeforeRemove,
          "移除商品后不得生成订单",
        );

        // Issue #126 Case 3: Window B unselects item -> 1st click rejects, returns to CartDrawer, preserves item
        const dlgUnselect = await openStaleCartCheckout([
          { listingId: fx.skuA.id, quantity: 10, selected: true },
          { listingId: fx.factorySku.id, quantity: 6, selected: false },
        ]);
        const ordersBeforeUnselect = (
          await apiReq(server.baseUrl, "GET", "/api/query?view=orders&scope=buyer", undefined, fx.buyer1.token)
        ).items.length;
        await apiCmd(
          server.baseUrl,
          "cart.batchChange",
          { items: [{ listingId: fx.skuA.id, quantity: 10, selected: false }] },
          fx.buyer1.token,
        );
        const [unselectPlaceResp] = await Promise.all([
          page.waitForResponse(
            (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/commands/order.place",
            { timeout: 12000 },
          ),
          dlgUnselect.getByRole("button", { name: "提交订单" }).click(),
        ]);
        assert.strictEqual(unselectPlaceResp.status(), 409);
        assert.strictEqual((await unselectPlaceResp.json()).code, "CART_CHANGED_REPREVIEW");
        await page.locator(".sf-cart-drawer").waitFor({ state: "visible", timeout: 8000 });
        assert.strictEqual(
          (await apiReq(server.baseUrl, "GET", "/api/query?view=orders&scope=buyer", undefined, fx.buyer1.token)).items.length,
          ordersBeforeUnselect,
          "取消勾选后不得生成订单",
        );

        // Issue #126 Control: Editing ONLY another shop's item lets current checkout submit normally
        const dlgControl = await openStaleCartCheckout([
          { listingId: fx.skuA.id, quantity: 10, selected: true },
          { listingId: fx.factorySku.id, quantity: 6, selected: false },
        ]);
        await apiCmd(
          server.baseUrl,
          "cart.batchChange",
          { items: [{ listingId: fx.factorySku.id, quantity: 8, selected: true }] },
          fx.buyer1.token,
        );
        await dlgControl.getByRole("button", { name: "提交订单" }).click();
        await page.getByRole("dialog", { name: "订单收银台" }).waitFor({ timeout: 10000 });
        const cartAfterControl = await apiReq(server.baseUrl, "GET", "/api/cart", undefined, fx.buyer1.token);
        const controlQtyMap = Object.fromEntries(
          (cartAfterControl.items || []).map((it) => [it.listingId, it.quantity]),
        );
        assert.strictEqual(controlQtyMap[fx.skuA.id], undefined, "本单 10 件应已结算扣清");
        assert.strictEqual(controlQtyMap[fx.factorySku.id], 8, "另一家店的最新改动 8 件应保留");

        await ctx.close();
        return { remainingCart: qtyMap, reconfirmedOrderId, controlQtyMap };
      },
    );

    // =========================================================================
    // B003: Checkout Price-Change Re-Confirmation & 4 Mandatory Commercial Disclosures
    // =========================================================================
    await runCase(
      "B003",
      "结算四项商业主体明示与卖家改价拦截：价格变动时阻断直接成单并强制二次确认",
      async () => {
        const ctx = await createAuthedContext(browser, fx.buyer1.token);
        const page = await ctx.newPage();
        let placeOrderAttempts = 0;
        page.on("request", (req) => {
          if (req.url().endsWith("/api/commands/order.place")) {
            placeOrderAttempts++;
          }
        });

        await page.goto(
          `${server.baseUrl}/console/#market/product/${encodeURIComponent(fx.repriceSku.id)}`,
          { waitUntil: "networkidle" },
        );
        await page.getByRole("button", { name: "立即订购" }).click();

        const dialog = page.getByRole("dialog", { name: "确认订单" });
        await dialog.waitFor({ timeout: 8000 });

        // Verify all 4 commercial disclosures are visible in DOM
        const disclosureCard = dialog.getByRole("region", {
          name: "交易主体与履约开票说明",
        });
        await disclosureCard.waitFor({ timeout: 8000 });
        const disclosureText = await disclosureCard.innerText();
        assert(
          disclosureText.includes("浙江易富路自营供应链有限公司"),
          "必须展示卖家法定主体名称 legalName",
        );
        assert(disclosureText.includes("销售与收款主体"), "必须展示销售与收款主体");
        assert(disclosureText.includes("履约发货方"), "必须展示履约发货方");
        assert(disclosureText.includes("运费计价规则"), "必须展示运费计价规则");
        assert(disclosureText.includes("发票开具规则"), "必须展示发票开具规则");

        const textInputs = dialog.locator(
          "input:not([type='radio']):not([type='checkbox']):not([type='file'])",
        );
        if ((await textInputs.count()) >= 3) {
          await textInputs.nth(0).fill("李经理");
          await textInputs.nth(1).fill("13987654321");
          await textInputs.nth(2).fill("杭州市余杭区文一西路998号");
          await textInputs.nth(2).blur();
        }
        // Wait until the initial authoritative quote (¥20.00 unit price) is rendered and ready to submit!
        const submitBtn = dialog.getByRole("button", { name: "提交订单" });
        await submitBtn.waitFor({ timeout: 8000 });

        // Seller reprices repriceSku from ¥20.00 (2000c) -> ¥25.00 (2500c) in-place while buyer is viewing CheckoutModal!
        const curOffer = await apiReq(
          server.baseUrl,
          "GET",
          `/api/resources/offers/${fx.repriceSku.targetId || fx.repriceSku.id}`,
          undefined,
          fx.selfSeller.token,
        );
        const repriced = await apiCmd(
          server.baseUrl,
          "wholesale.reprice",
          {
            offerId: curOffer.id,
            expectedVersion: curOffer.version,
            minOrderQty: curOffer.minOrderQty,
            purchaseStep: curOffer.purchaseStep,
            tiers: [
              { threshold: 1, unitPriceCents: 2500 },
              { threshold: 20, unitPriceCents: 2300 },
            ],
          },
          fx.selfSeller.token,
        );
        await apiCmd(
          server.baseUrl,
          "listing.review",
          {
            listingId: fx.repriceSku.id,
            expectedContentVersion: repriced.version,
            approve: true,
            reason: "调价审核通过",
          },
          fx.reviewer.token,
        );

        const ordersBefore = (
          await apiReq(
            server.baseUrl,
            "GET",
            "/api/query?view=orders&scope=buyer",
            undefined,
            fx.buyer1.token,
          )
        ).items.length;

        // 1st click on 提交订单: must catch price change, NOT create order, and render .sf-price-diff-banner!
        await dialog.getByRole("button", { name: "提交订单" }).click();
        const diffBanner = dialog.locator(".sf-price-diff-banner");
        await diffBanner.waitFor({ timeout: 8000 });
        const diffText = await diffBanner.innerText();
        assert(
          diffText.includes("确认新价并提交"),
          `应渲染价格变动确认横幅，实际: ${diffText}`,
        );

        const ordersAfterFirstClick = (
          await apiReq(
            server.baseUrl,
            "GET",
            "/api/query?view=orders&scope=buyer",
            undefined,
            fx.buyer1.token,
          )
        ).items.length;
        assert.strictEqual(
          ordersAfterFirstClick,
          ordersBefore,
          "价格发生变动时第1次点击严禁静默生成新价订单",
        );

        // 2nd explicit click on 确认新价并提交 -> places order at confirmed ¥25.00 unit price!
        await dialog
          .getByRole("button", { name: "确认新价并提交" })
          .click();
        await page
          .getByRole("dialog", { name: "订单收银台" })
          .waitFor({ timeout: 10000 });

        const ordersAfterConfirm = (
          await apiReq(
            server.baseUrl,
            "GET",
            "/api/query?view=orders&scope=buyer",
            undefined,
            fx.buyer1.token,
          )
        ).items;
        assert.strictEqual(ordersAfterConfirm.length, ordersBefore + 1);
        await ctx.close();
        return { placeOrderAttempts, diffBannerSnippet: diffText.slice(0, 80) };
      },
    );

    // =========================================================================
    // B004: 1-Step Pickup Lookup-by-Code, Split-Batch Authoritative Order State & Rate Limit
    // =========================================================================
    await runCase(
      "B004",
      "门店自提单步输码核查、分批提货保持部分发货（拒绝前端伪造整单完成）与防爆破 429 限流",
      async () => {
        // Place & pay a 10-unit PICKUP order
        const quote = await apiCmd(
          server.baseUrl,
          "checkout.preview",
          {
            selections: [{ listingId: fx.skuA.id, quantity: 10 }],
            pickupPointId: fx.pickupPoint.id,
            delivery: {
              method: "PICKUP",
              receiver: "赵店长",
              phone: "13600009999",
              address: fx.pickupPoint.address,
              pickupPointId: fx.pickupPoint.id,
            },
          },
          fx.buyer1.token,
        );
        const order = await apiCmd(
          server.baseUrl,
          "order.place",
          { checkoutQuoteId: quote.id },
          fx.buyer1.token,
        );
        await payOrderViaSimulator(server.baseUrl, order.id, fx.buyer1.token);

        // Merchant prepares Batch 1 = 4 units (out of 10)
        const pickupExp = new Date(Date.now() + 72 * 3600 * 1000).toISOString();
        const lineId = order.lines[0].lineId;
        const ship1 = await apiCmd(
          server.baseUrl,
          "shipment.create",
          {
            orderId: order.id,
            carrier: "",
            trackingNo: "",
            pickupExpiresAt: pickupExp,
            quantities: { [lineId]: 4 },
            pickupLocation: fx.pickupPoint.address,
          },
          fx.selfSeller.token,
        );
        const code1Resp = await apiReq(
          server.baseUrl,
          "GET",
          `/api/pickup-code/${ship1.id}`,
          undefined,
          fx.buyer1.token,
        );
        const code1 = code1Resp.code;
        assert.strictEqual(code1.length, 8, "应生成8位自提码");

        const ctx = await createAuthedContext(browser, fx.selfSeller.token);
        const page = await ctx.newPage();
        await page.goto(`${server.baseUrl}/console/#merchant`, {
          waitUntil: "networkidle",
        });
        await page.getByText("订单发货").first().click();

        const stationInput = page.getByLabel("自提核销台提货码");
        await stationInput.waitFor({ timeout: 10000 });
        await stationInput.fill(code1);
        await page.getByRole("button", { name: "核查提货单" }).click();

        const previewCard = page.getByRole("region", {
          name: "待交付商品核对卡片",
        });
        await previewCard.waitFor({ timeout: 8000 });
        const previewText = await previewCard.innerText();
        assert(
          previewText.includes("分批提货 · 本次核销后订单仍有未结明细"),
          `4/10分批自提预览必须提示分批未完结，实际: ${previewText}`,
        );
        assert.match(previewText, /本次交付\s*4\s*件\s*\/\s*订购总件数\s*10\s*件/);

        async function confirmHandover(shipment, quantity) {
          const [response] = await Promise.all([
            page.waitForResponse(r => r.request().method() === "POST" &&
              new URL(r.url()).pathname === "/api/commands/shipment.pickup"),
            previewCard.getByRole("button", { name: "确认当面交付并核销" }).click(),
          ]);
          assert.strictEqual(response.status(), 200);
          const { data } = await response.json();
          assert.strictEqual(data.id, shipment.id);
          assert.strictEqual(data.received[lineId], quantity);
          await previewCard.waitFor({ state: "hidden" });
        }
        await confirmHandover(ship1, 4);

        const orderAfterBatch1 = await apiReq(
          server.baseUrl,
          "GET",
          `/api/resources/orders/${order.id}`,
          undefined,
          fx.selfSeller.token,
        );
        assert.strictEqual(
          orderAfterBatch1.state,
          "ACTIVE",
          "4/10分批核销后服务端订单必须仍为 ACTIVE",
        );

        // Verify UI DONE tab does NOT falsely contain this partial order!
        await page
          .locator(".shipping-table-card .supplier-tabs button")
          .filter({ hasText: "已完成" })
          .click();
        await page
          .locator(".shipping-table-card .supplier-tabs button.is-active")
          .filter({ hasText: "已完成" })
          .waitFor({ state: "visible", timeout: 8000 });
        const doneBodyText = await page.locator("main").innerText();
        assert(
          !doneBodyText.includes(order.id),
          "4/10分批核销后『已完成』标签页严禁伪造展示未完结订单",
        );

        // Prepare & verify Batch 2 = remaining 6 units -> now order becomes COMPLETED!
        const ship2 = await apiCmd(
          server.baseUrl,
          "shipment.create",
          {
            orderId: order.id,
            carrier: "",
            trackingNo: "",
            pickupExpiresAt: pickupExp,
            quantities: { [lineId]: 6 },
            pickupLocation: fx.pickupPoint.address,
          },
          fx.selfSeller.token,
        );
        const code2 = (
          await apiReq(
            server.baseUrl,
            "GET",
            `/api/pickup-code/${ship2.id}`,
            undefined,
            fx.buyer1.token,
          )
        ).code;

        await stationInput.fill(code2);
        await page.getByRole("button", { name: "核查提货单" }).click();
        await previewCard.waitFor({ timeout: 8000 });
        assert(
          (await previewCard.innerText()).includes("核销后整单完结"),
          "剩余6/10核查应显示『核销后整单完结』",
        );
        await confirmHandover(ship2, 6);

        const orderAfterBatch2 = await apiReq(
          server.baseUrl,
          "GET",
          `/api/resources/orders/${order.id}`,
          undefined,
          fx.selfSeller.token,
        );
        assert.strictEqual(orderAfterBatch2.state, "COMPLETED");

        await ctx.close();
        return {
          orderId: order.id,
          afterBatch1State: orderAfterBatch1.state,
          afterBatch2State: orderAfterBatch2.state,
        };
      },
    );

    // =========================================================================
    // B005: Special VAT Invoice -> Partial Refund -> Live 登记红冲 (RED_FLUSH_REQUIRED) -> Net Re-Invoice
    // =========================================================================
    await runCase(
      "B005",
      "专票开具→部分退款触发待红冲(RED_FLUSH_REQUIRED)→财务实机登记红冲→买家按剩余实付净额重申发票",
      async () => {
        // Place, pay, ship, receive a ¥200.00 (10 units * ¥20.00, pickup ¥0 freight) self-operated order
        const q = await apiCmd(
          server.baseUrl,
          "checkout.preview",
          {
            selections: [{ listingId: fx.skuA.id, quantity: 10 }],
            pickupPointId: fx.pickupPoint.id,
            delivery: {
              method: "PICKUP",
              receiver: "财务验收员",
              phone: "13511112222",
              address: fx.pickupPoint.address,
              pickupPointId: fx.pickupPoint.id,
            },
          },
          fx.buyer2.token,
        );
        const ord = await apiCmd(
          server.baseUrl,
          "order.place",
          { checkoutQuoteId: q.id },
          fx.buyer2.token,
        );
        await payOrderViaSimulator(server.baseUrl, ord.id, fx.buyer2.token);
        const lineId = ord.lines[0].lineId;
        const sh = await apiCmd(
          server.baseUrl,
          "shipment.create",
          {
            orderId: ord.id,
            carrier: "",
            trackingNo: "",
            pickupExpiresAt: new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
            quantities: { [lineId]: 10 },
            pickupLocation: fx.pickupPoint.address,
          },
          fx.selfSeller.token,
        );
        const pCode = (
          await apiReq(
            server.baseUrl,
            "GET",
            `/api/pickup-code/${sh.id}`,
            undefined,
            fx.buyer2.token,
          )
        ).code;
        await apiCmd(
          server.baseUrl,
          "shipment.pickup",
          { shipmentId: sh.id, code: pCode },
          fx.selfSeller.token,
        );

        // Buyer requests SPECIAL VAT invoice (¥200.00 = 20000c) and Finance issues it
        const invReq = await apiCmd(
          server.baseUrl,
          "invoice.request",
          {
            orderId: ord.id,
            invoiceType: "SPECIAL",
            buyerKind: "ENTERPRISE",
            title: "杭州测试采购贸易有限公司",
            taxId: "91330100MA27TEST99",
            email: "fin@example.com",
            bankName: "招商银行杭州分行",
            bankAccount: "5719000011112222",
            registerAddress: "杭州市西湖区教工路1号",
            registerPhone: "0571-88990011",
          },
          fx.buyer2.token,
        );
        const pdfEv = (
          await apiCmd(
            server.baseUrl,
            "evidence.upload",
            {
              mediaType: "application/pdf",
              base64: MINIMAL_PDF_B64,
              purpose: "INVOICE",
            },
            fx.finance.token,
          )
        ).id;
        await apiCmd(
          server.baseUrl,
          "invoice.issue",
          {
            invoiceId: invReq.id,
            invoiceNo: "INV-20261124-0001",
            evidenceId: pdfEv,
          },
          fx.finance.token,
        );

        // Partial refund of 2 units (¥40.00 = 4000c) -> net paid = ¥160.00 (16000c) -> invoice becomes RED_FLUSH_REQUIRED!
        const asEv = (
          await apiCmd(
            server.baseUrl,
            "evidence.upload",
            {
              mediaType: "image/png",
              base64: PNG_1X1,
              purpose: "AFTERSALES",
            },
            fx.buyer2.token,
          )
        ).id;
        const asCase = await apiCmd(
          server.baseUrl,
          "aftersales.open",
          {
            orderId: ord.id,
            type: "REFUND_ONLY",
            quantities: { [lineId]: 2 },
            includeFreight: false,
            reason: "2箱外箱破损协商部分退差",
            evidenceIds: [asEv],
          },
          fx.buyer2.token,
        );
        await apiCmd(
          server.baseUrl,
          "aftersales.review",
          {
            afterSalesId: asCase.id,
            approve: true,
            reason: "同意2箱部分退款",
          },
          fx.selfSeller.token,
        );
        const refundOrd = await apiCmd(
          server.baseUrl,
          "refund.request",
          { afterSalesId: asCase.id },
          fx.selfSeller.token,
        );
        await apiReq(
          server.baseUrl,
          "POST",
          "/api/wechat/refund",
          { refundId: refundOrd.id },
          fx.finance.token,
        );
        await apiReq(
          server.baseUrl,
          "POST",
          "/api/admin/run-jobs",
          {},
          fx.adminToken,
        );

        const invAfterRefund = await apiReq(
          server.baseUrl,
          "GET",
          `/api/resources/invoices/${invReq.id}`,
          undefined,
          fx.finance.token,
        );
        assert.strictEqual(invAfterRefund.state, "RED_FLUSH_REQUIRED");

        // Finance opens #platform -> 资金与对账 -> 自营开票 -> clicks 登记红冲 in real browser!
        const finCtx = await createAuthedContext(browser, fx.finance.token);
        const finPage = await finCtx.newPage();
        await finPage.goto(`${server.baseUrl}/console/#platform`, {
          waitUntil: "networkidle",
        });
        await finPage.getByRole("button", { name: /财务与对账/ }).click();
        await finPage.getByRole("button", { name: /自营开票/ }).click();

        const invoiceRow = finPage.locator(".data-tr").filter({
          has: finPage.getByTitle('点击复制完整编号：' + invReq.id, { exact: true }),
        });
        const redFlushBtn = invoiceRow.getByRole("button", { name: "登记红冲" });
        await redFlushBtn.waitFor({ timeout: 10000 });
        await redFlushBtn.click();

        const drawer = finPage.getByRole("dialog");
        await drawer.waitFor({ timeout: 8000 });
        await drawer.getByLabel("实际红冲金额（分，填正数）").fill(String(invAfterRefund.amountCents));
        const [redFlushResponse] = await Promise.all([
          finPage.waitForResponse((response) =>
            new URL(response.url()).pathname === "/api/commands/invoice.markRedFlushed" &&
            response.request().method() === "POST" &&
            response.request().postDataJSON()?.invoiceId === invReq.id
          ),
          drawer.getByRole("button", { name: /确认登记红冲|登记红冲|提交/ }).click(),
        ]);
        assert.strictEqual(redFlushResponse.status(), 200);
        const redFlushResult = await redFlushResponse.json();
        assert.strictEqual(redFlushResult.data.id, invReq.id);
        assert.strictEqual(redFlushResult.data.state, "RED_FLUSHED");

        const invAfterRedFlush = await apiReq(
          server.baseUrl,
          "GET",
          `/api/resources/invoices/${invReq.id}`,
          undefined,
          fx.finance.token,
        );
        assert.strictEqual(
          invAfterRedFlush.state,
          "RED_FLUSHED",
          "财务在浏览器点击登记红冲后发票状态应更新为 RED_FLUSHED",
        );
        await finCtx.close();

        // Buyer opens #market/buyer/invoices -> clicks 按剩余实付净额重申发票 -> resubmits ¥160.00!
        const buyCtx = await createAuthedContext(browser, fx.buyer2.token);
        const buyPage = await buyCtx.newPage();
        await buyPage.goto(`${server.baseUrl}/console/#market/buyer/invoices`, {
          waitUntil: "networkidle",
        });
        const invoiceCard = buyPage.locator(".sf-profile-card").filter({ hasText: "INV-20261124-0001" });
        await invoiceCard.getByRole("button", { name: "查看票据历史" }).click();
        await invoiceCard.getByText("蓝票 INV-20261124-0001", { exact: false }).waitFor();
        await invoiceCard.getByText("红票 " + invAfterRedFlush.redFlushInvoiceNo, { exact: false }).waitFor();
        assert.strictEqual(invAfterRedFlush.redAmountVerificationRequired, false);
        assert.deepStrictEqual(invAfterRedFlush.history.map(doc => [doc.blueInvoiceNo, doc.amountCents]),
          [["INV-20261124-0001", invAfterRefund.amountCents], ["INV-20261124-0001", invAfterRefund.amountCents]]);
        const reApplyBtn = buyPage
          .getByRole("button", { name: /重新开票|按剩余实付净额重申发票/ })
          .first();
        await reApplyBtn.waitFor({ timeout: 10000 });
        await reApplyBtn.click();

        const invModal = buyPage.getByRole("dialog");
        await invModal.waitFor({ timeout: 8000 });
        assert(
          (await invModal.innerText()).includes("160.00"),
          "重申发票弹窗必须展示剩余可开票实付净额 ¥160.00",
        );
        const [invSubmitResp] = await Promise.all([
          buyPage.waitForResponse(
            (r) =>
              r.request().method() === "POST" &&
              new URL(r.url()).pathname === "/api/commands/invoice.request",
            { timeout: 12000 },
          ),
          invModal.locator('button[type="submit"]').click(),
        ]);
        assert.strictEqual(invSubmitResp.status(), 200);
        await invModal.waitFor({ state: "detached", timeout: 8000 });

        const invAfterResubmit = await apiReq(
          server.baseUrl,
          "GET",
          `/api/resources/invoices/${invReq.id}`,
          undefined,
          fx.buyer2.token,
        );
        assert.strictEqual(invAfterResubmit.state, "REQUESTED");
        assert.strictEqual(
          invAfterResubmit.amountCents,
          16000,
          "重申开票金额必须等于剩余实付净额 ¥160.00 (16000分)",
        );
        assert(
          Boolean(invAfterResubmit.redFlushInvoiceNo),
          "重申后必须保留原红字发票号审计记录",
        );
        await buyCtx.close();
        return {
          invoiceId: invReq.id,
          resubmittedAmountCents: invAfterResubmit.amountCents,
          preservedRedFlushNo: invAfterResubmit.redFlushInvoiceNo,
        };
      },
    );

    // =========================================================================
    // B006: Platform & Merchant Listing Load — Prove 0 N+1 HTTP Storm
    // =========================================================================
    await runCase(
      "B006",
      "管理端列表 N+1 彻底消除验证：>=20 件商品加载仅发 1 次 enrich=true 查询且单品详情/库存风暴为 0",
      async () => {
        const ctx = await createAuthedContext(browser, fx.adminToken);
        const page = await ctx.newPage();
        const apiUrls = [];
        page.on("request", (req) => {
          const u = new URL(req.url());
          if (u.pathname.startsWith("/api/")) {
            apiUrls.push(`${req.method()} ${u.pathname}${u.search}`);
          }
        });

        await page.goto(`${server.baseUrl}/console/#platform`, {
          waitUntil: "networkidle",
        });
        await page
          .locator(".side-nav")
          .getByRole("button", { name: /商品|批发/ })
          .first()
          .click();
        await page
          .locator(".list-page")
          .waitFor({ state: "visible", timeout: 12000 });
        await page.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            ),
        );

        const enrichedListingCalls = apiUrls.filter(
          (u) => u.includes("view=listings") && u.includes("enrich=true"),
        );
        const perItemStormCalls = apiUrls.filter(
          (u) =>
            u.startsWith("GET /api/resources/offers/") ||
            u.startsWith("GET /api/resources/lots/") ||
            u.startsWith("GET /api/resources/inventory/"),
        );

        assert(
          enrichedListingCalls.length >= 1,
          `应调用 view=listings&enrich=true 批量查询，实际请求: ${JSON.stringify(apiUrls)}`,
        );
        assert.strictEqual(
          perItemStormCalls.length,
          0,
          `单品 offers/lots/inventory 循环请求数必须为 0，实际触发了 ${perItemStormCalls.length} 次`,
        );
        await ctx.close();
        return {
          totalApiRequests: apiUrls.length,
          enrichedListingCalls: enrichedListingCalls.length,
          perItemStormCalls: perItemStormCalls.length,
        };
      },
    );

    // =========================================================================
    // B007: 3-State Error Honesty (HTTP 500 != Empty), Cross-Supplier Race Isolation & Safe CSV
    // =========================================================================
    await runCase(
      "B007",
      "三态错误诚实性（审计/派单500绝不伪装无数据）、跨供应商慢请求代次隔离与CSV公式注入转义",
      async () => {
        // 1. Audit HTTP 500 in #platform Settings + CSV formula sanitization in #platform Orders
        const formulaOrderQuote = await apiCmd(
          server.baseUrl,
          "checkout.preview",
          {
            selections: [{ listingId: fx.skuA.id, quantity: 2 }],
            delivery: {
              method: "SHIP",
              receiver: "  =CMD|' /C calc'!A0",
              phone: "13700001234",
              address: "\t+SUM(A1:A2)测试路1号",
            },
          },
          fx.buyer1.token,
        );
        await apiCmd(
          server.baseUrl,
          "order.place",
          { checkoutQuoteId: formulaOrderQuote.id },
          fx.buyer1.token,
        );

        const adminCtx = await createAuthedContext(browser, fx.adminToken);
        const adminPage = await adminCtx.newPage();
        await adminPage.route("**/api/query*view=audit*", (route) =>
          route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({
              error: { code: "INTERNAL_ERROR", message: "Simulated DB outage" },
            }),
          }),
        );

        await adminPage.goto(`${server.baseUrl}/console/#platform`, {
          waitUntil: "networkidle",
        });
        const [auditResp] = await Promise.all([
          adminPage.waitForResponse((r) => r.url().includes("view=audit"), {
            timeout: 12000,
          }),
          adminPage
            .locator(".side-nav")
            .getByRole("button", { name: "系统设置" })
            .first()
            .click(),
        ]);
        assert.strictEqual(auditResp.status(), 500);
        await adminPage
          .locator('[role="alert"]')
          .first()
          .waitFor({ state: "visible", timeout: 12000 });

        const settingsText = await adminPage.locator("main").innerText();
        assert(
          !settingsText.includes("暂无匹配的审计记录"),
          "审计接口返回 HTTP 500 时严禁渲染『暂无匹配的审计记录』",
        );
        assert(
          (await adminPage.locator('[role="alert"]').count()) > 0,
          "审计接口返回 HTTP 500 时必须渲染 role=alert 错误横幅",
        );

        // Export Orders CSV and verify formula neutralization!
        await adminPage
          .locator(".side-nav")
          .getByRole("button", { name: /订单/ })
          .first()
          .click();
        await adminPage
          .getByRole("heading", { name: /订单/ })
          .first()
          .waitFor({ state: "visible", timeout: 12000 });
        const exportOrdersBtn = adminPage
          .locator("button:not([disabled])")
          .filter({ hasText: /导出/ })
          .first();
        await exportOrdersBtn.waitFor({ state: "visible", timeout: 8000 });
        const [download] = await Promise.all([
          adminPage.waitForEvent("download", { timeout: 10000 }),
          exportOrdersBtn.click(),
        ]);
        const dlPath = await download.path();
        const csvContent = fs.readFileSync(dlPath, "utf8");
        assert(
          csvContent.includes("'=CMD") && !csvContent.includes(",=CMD"),
          `导出CSV必须对公式注入前置单引号转义，实际CSV片段: ${csvContent.slice(0, 500)}`,
        );
        await adminCtx.close();

        // 2. Supplier Portal: HTTP 500 honesty + cross-supplier async race isolation
        const supCtx = await createAuthedContext(
          browser,
          fx.supplierPortalUser.token,
        );
        const supPage = await supCtx.newPage();
        let failDispatches = true;
        let resolveSupADelay = null;
        let supADelayDone = Promise.resolve();
        await supPage.route("**/api/query*view=dispatches*", async (route) => {
          const url = route.request().url();
          if (failDispatches) {
            return route.fulfill({
              status: 500,
              contentType: "application/json",
              body: JSON.stringify({
                error: { code: "INTERNAL_ERROR", message: "Dispatch read timeout" },
              }),
            });
          }
          if (url.includes(`supplierId=${fx.supA.id}`)) {
            await new Promise((r) => setTimeout(r, 650));
            try {
              const response = await route.fetch({ timeout: 5000 });
              await route.fulfill({ response });
            } catch {
              // Request may already be aborted by useRequestEpoch after switching to Supplier B
            } finally {
              resolveSupADelay?.();
            }
            return;
          }
          return route.continue();
        });

        await supPage.goto(`${server.baseUrl}/console/#supplier`, {
          waitUntil: "networkidle",
        });
        await supPage
          .locator('[role="alert"]')
          .first()
          .waitFor({ state: "visible", timeout: 8000 });
        const supErrText = await supPage.locator("body").innerText();
        assert(
          !supErrText.includes("当前无积压派单"),
          "派单查询返回 HTTP 500 时严禁渲染『当前无积压派单』",
        );
        assert(
          (await supPage.locator('[role="alert"]').count()) > 0,
          "派单查询失败时必须显示 role=alert 错误提示与重试入口",
        );

        // Now re-enable network, trigger slow Supplier A load then immediately switch to Supplier B!
        failDispatches = false;
        const supSelect = supPage.getByLabel("选择代发供应商");
        if ((await supSelect.count()) > 0) {
          supADelayDone = new Promise((resolve) => {
            resolveSupADelay = resolve;
          });
          const supAReqPromise = supPage.waitForRequest(
            (req) =>
              req.url().includes("view=dispatches") &&
              req.url().includes(`supplierId=${fx.supA.id}`),
            { timeout: 8000 },
          );
          if ((await supSelect.inputValue()) === fx.supA.id) {
            await supPage
              .getByRole("button", { name: /重新加载|刷新派单/ })
              .first()
              .click();
          } else {
            await supSelect.selectOption(fx.supA.id);
          }
          await supAReqPromise;

          const [supBResp] = await Promise.all([
            supPage.waitForResponse(
              (res) =>
                res.url().includes("view=dispatches") &&
                res.url().includes(`supplierId=${fx.supB.id}`),
              { timeout: 8000 },
            ),
            supSelect.selectOption(fx.supB.id),
          ]);
          assert.strictEqual(supBResp.status(), 200);

          await supPage
            .getByText(/NB-B-02|垃圾桶/)
            .first()
            .waitFor({ state: "visible", timeout: 8000 });
          await supADelayDone;
          await supPage.evaluate(
            () =>
              new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(resolve)),
              ),
          );

          const afterRaceText = await supPage.locator("body").innerText();
          assert(
            afterRaceText.includes("NB-B-02") ||
              afterRaceText.includes("垃圾桶"),
            "切换至供应商B后必须展示供应商B派单",
          );
          assert(
            !afterRaceText.includes("YW-A-01"),
            "供应商A延迟响应严禁覆盖当前选中的供应商B页面数据",
          );
        }
        await supCtx.close();
        return { csvFormulaNeutralized: true, supplierRaceIsolated: true };
      },
    );

    // =========================================================================
    // B008: Independent Storefront URL Hash Routing, F5 Refresh Recovery & Dirty Drawer Guard
    // =========================================================================
    await runCase(
      "B008",
      "独立路由（#market/product|shop）F5刷新恢复、浏览器后退与未保存抽屉 Escape 拦截保护",
      async () => {
        const ctx = await createAuthedContext(browser, fx.selfSeller.token);
        const page = await ctx.newPage();

        // Cold boot directly into #market/product/<skuA>
        await page.goto(
          `${server.baseUrl}/console/#market/product/${encodeURIComponent(fx.skuA.id)}`,
          { waitUntil: "networkidle" },
        );
        await page.getByText("返回商品列表").first().waitFor({ timeout: 10000 });
        assert(
          page.url().includes(`#market/product/${encodeURIComponent(fx.skuA.id)}`),
          `冷启动应保持商品独立hash路由，实际: ${page.url()}`,
        );

        // Reload (F5) and confirm product detail is preserved!
        await page.reload({ waitUntil: "networkidle" });
        await page.getByText("返回商品列表").first().waitFor({ timeout: 10000 });
        assert(
          (await page.locator("body").innerText()).includes("封箱胶带"),
          "F5 刷新后必须恢复当前商品详情视图",
        );

        // Navigate to Shop view -> URL becomes #market/shop/<merchantId> -> Browser Back returns to Product!
        await page.getByRole("button", { name: /进店逛逛|进入店铺|查看本店/ }).first().click();
        await page.waitForURL((url) => url.hash === `#market/shop/${encodeURIComponent(fx.selfMerchant.id)}`);
        assert(
          page.url().includes(`#market/shop/${encodeURIComponent(fx.selfMerchant.id)}`),
          `进入店铺后URL应更新为 #market/shop/:id，实际: ${page.url()}`,
        );
        await page.goBack({ waitUntil: "networkidle" });
        await page.getByText("返回商品列表").first().waitFor({ timeout: 8000 });
        assert(
          page.url().includes("#market/product/"),
          "浏览器后退应回到商品详情路由",
        );

        // Dirty-form close guard in Merchant OffersPage -> 发布批发商品
        await page.getByRole("navigation", { name: "买家快捷导航" })
          .getByRole("button", { name: "卖家中心", exact: true }).click();
        await page.waitForURL((url) => url.hash === "#merchant");
        const merchantNav = page.getByRole("navigation", { name: "商家工作台导航" });
        await merchantNav.getByRole("button", { name: "商品与报价", exact: true }).click();
        await page.getByRole("button", { name: "发布批发商品", exact: true }).click();

        const createDialog = page.getByRole("dialog", { name: "发布批发商品", exact: true });
        await createDialog.waitFor({ timeout: 8000 });
        await createDialog.getByRole("textbox", { name: "批发商品标题", exact: true })
          .fill("未保存的测试批发新品标题");

        // Press Escape -> Drawer MUST NOT close immediately when dirty!
        await page.keyboard.press("Escape");
        const dirtyAlert = createDialog.getByRole("alert").filter({ hasText: /放弃|未保存/ });
        await dirtyAlert.waitFor();
        assert(
          await createDialog.isVisible(),
          "抽屉存在未保存输入时按 Escape 必须拦截并保留抽屉，防止误丢表单",
        );
        const dialogText = await dirtyAlert.innerText();
        assert(
          dialogText.includes("放弃") || dialogText.includes("未保存"),
          "按 Escape 后应展示未保存确认提示条",
        );

        // Also verify 9 wrong pickup code lookups trigger HTTP 429 RATE_LIMITED at end of suite
        let rateLimitedStatus = 0;
        for (let i = 0; i < 9; i++) {
          const r = await httpJson(
            server.baseUrl,
            "POST",
            "/api/pickup-code/lookup",
            { merchantId: fx.selfMerchant.id, code: "99999999" },
            fx.selfSeller.token,
          );
          rateLimitedStatus = r.status;
        }
        assert.strictEqual(
          rateLimitedStatus,
          429,
          "连续超过8次错误提货码核查必须触发 429 RATE_LIMITED 防爆破限流",
        );

        await ctx.close();
        return {
          hashRoutingVerified: true,
          dirtyEscapeIntercepted: true,
          rateLimitedStatus,
        };
      },
    );

    // =========================================================================
    // B009: Payment & External Logistics Sandboxes End-to-End Closed Loop
    // =========================================================================
    await runCase(
      "B009",
      "支付与外部物流沙箱闭环（1键模拟对公回单→财务核验放行→商家一键电子面单发货→买家查看模拟物流轨迹→微信发货同步沙箱）",
      async () => {
        // 1. Buyer places an express order & submits 1-click sandbox bank transfer receipt
        const buyCtx = await createAuthedContext(browser, fx.buyer1.token);
        const buyPage = await buyCtx.newPage();
        await buyPage.goto(
          `${server.baseUrl}/console/#market/product/${encodeURIComponent(fx.skuA.id)}`,
          { waitUntil: "networkidle" },
        );
        await buyPage.getByRole("button", { name: "立即订购" }).click();

        const checkoutDialog = buyPage.getByRole("dialog", { name: "确认订单" });
        await checkoutDialog.waitFor({ timeout: 8000 });
        const textInputs = checkoutDialog.locator(
          "input:not([type='radio']):not([type='checkbox']):not([type='file'])",
        );
        if ((await textInputs.count()) >= 3) {
          await textInputs.nth(0).fill("沙箱测试采购员");
          await textInputs.nth(1).fill("13800138999");
          await textInputs.nth(2).fill("杭州市西湖区文三路888号沙箱联调仓");
          await buyPage.evaluate(
            () =>
              new Promise((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(resolve)),
              ),
          );
          await Promise.all([
            buyPage.waitForResponse(
              (r) =>
                r.request().method() === "POST" &&
                new URL(r.url()).pathname === "/api/commands/checkout.preview",
              { timeout: 12000 },
            ),
            textInputs.nth(2).blur(),
          ]);
        }
        await checkoutDialog
          .getByRole("button", { name: "提交订单" })
          .waitFor({ state: "visible", timeout: 12000 });

        const placeOrderPromise = buyPage.waitForResponse(
          (res) =>
            res.url().endsWith("/api/commands/order.place") &&
            res.status() === 200,
        );
        await checkoutDialog.getByRole("button", { name: "提交订单" }).click();
        const placedBody = await (await placeOrderPromise).json();
        const bankOrderId = placedBody.data?.id || placedBody.id;
        assert(bankOrderId, "下单必须返回真实 orderId");

        const cashierDialog = buyPage.getByRole("dialog", { name: "订单收银台" });
        await cashierDialog.waitFor({ timeout: 10000 });
        await cashierDialog.getByRole("button", { name: /上传电子回单/ }).click();
        await cashierDialog.locator(".sf-sandbox-bank-box").waitFor({ timeout: 5000 });
        assert(
          (await cashierDialog.locator(".sf-sandbox-bank-box").innerText()).includes(
            "模拟对公收款专户",
          ),
          "对公转账收银台必须明确提示模拟收款专户非真实汇款",
        );

        const voucherRespPromise = buyPage.waitForResponse(
          (res) =>
            res.url().endsWith("/api/commands/payment.voucher") &&
            res.status() === 200,
        );
        await cashierDialog
          .getByRole("button", { name: /一键生成模拟回单并提交核验/ })
          .click();
        const voucherBody = await (await voucherRespPromise).json();
        const createdVoucher = voucherBody.data || voucherBody;
        assert.strictEqual(
          createdVoucher.state,
          "SUBMITTED",
          "一键生成模拟回单后必须创建状态为 SUBMITTED 的银行回单记录",
        );

        const ordAfterVoucher = await apiReq(
          server.baseUrl,
          "GET",
          `/api/resources/orders/${bankOrderId}`,
          undefined,
          fx.buyer1.token,
        );
        assert.strictEqual(
          ordAfterVoucher.paymentState,
          "UNPAID",
          "仅上传银行回单图片严禁伪造入账，财务核验前订单支付状态必须仍为 UNPAID",
        );
        await buyCtx.close();

        // 2. Finance verifies bank receipt in #platform -> 财务与对账 -> 收款核验
        const finCtx = await createAuthedContext(browser, fx.finance.token);
        const finPage = await finCtx.newPage();
        await finPage.goto(`${server.baseUrl}/console/#platform`, {
          waitUntil: "networkidle",
        });
        await finPage.getByRole("button", { name: /财务与对账/ }).click();
        await finPage.getByRole("button", { name: /收款核验/ }).click();

        const verifyRowBtn = finPage
          .getByRole("button", { name: "核验水单" })
          .first();
        await verifyRowBtn.waitFor({ timeout: 10000 });
        await verifyRowBtn.click();

        const verifyDrawer = finPage.getByRole("dialog");
        await verifyDrawer.waitFor({ timeout: 8000 });
        await verifyDrawer
          .locator('input[placeholder*="银行实际入账流水号"]')
          .fill("CMB-SIM-20261125-001");
        const [verifyBankResp] = await Promise.all([
          finPage.waitForResponse(
            (r) =>
              r.request().method() === "POST" &&
              new URL(r.url()).pathname === "/api/commands/payment.verifyBank",
            { timeout: 12000 },
          ),
          verifyDrawer
            .getByRole("button", { name: "确认到账并放行订单" })
            .click(),
        ]);
        assert.strictEqual(verifyBankResp.status(), 200);
        await verifyDrawer.waitFor({ state: "detached", timeout: 12000 });

        const ordAfterBankVerify = await apiReq(
          server.baseUrl,
          "GET",
          `/api/resources/orders/${bankOrderId}`,
          undefined,
          fx.finance.token,
        );
        assert.strictEqual(
          ordAfterBankVerify.paymentState,
          "PAID",
          "财务核验模拟对公回单后订单必须变为 PAID 放行待发货",
        );
        assert.strictEqual(
          ordAfterBankVerify.delivery?.method,
          "SHIP",
          `B009 订单应为物流配送，实际: ${JSON.stringify(ordAfterBankVerify.delivery)}`,
        );

        // 3. Merchant opens #merchant -> 订单发货 -> 1-click simulated electronic waybill + ship + inline tracking
        const merCtx = await createAuthedContext(browser, fx.selfSeller.token);
        const merPage = await merCtx.newPage();
        await merPage.goto(`${server.baseUrl}/console/#merchant`, {
          waitUntil: "networkidle",
        });
        await merPage.getByRole("button", { name: "订单发货" }).first().click();
        await merPage
          .locator(".shipping-page")
          .waitFor({ state: "visible", timeout: 12000 });

        const targetRow = merPage
          .locator(".supplier-table-row")
          .filter({ has: merPage.getByLabel(`选择订单${bankOrderId}`) })
          .first();
        await targetRow.waitFor({ timeout: 10000 });
        await targetRow.getByRole("button", { name: /去发货|立即发货/ }).click();

        const shipDrawer = merPage.getByRole("dialog");
        await shipDrawer.waitFor({ timeout: 8000 });
        await shipDrawer
          .getByRole("button", { name: "一键获取模拟电子面单" })
          .click();
        const previewCard = shipDrawer.locator(".waybill-preview-card");
        await previewCard.waitFor({ timeout: 8000 });
        const previewText = await previewCard.innerText();
        assert(
          previewText.includes("模拟电子面单"),
          "必须渲染带沙箱水印的热敏电子面单预览卡",
        );

        const trackingInput = shipDrawer.locator(
          'input[placeholder*="真实物流单号"]',
        );
        const issuedTrackingNo = await trackingInput.inputValue();
        assert(
          /^SF1688\d+$/.test(issuedTrackingNo),
          `顺丰模拟电子面单号应以 SF1688 开头，实际: ${issuedTrackingNo}`,
        );

        const [shipResp] = await Promise.all([
          merPage.waitForResponse(
            (r) =>
              r.request().method() === "POST" &&
              new URL(r.url()).pathname === "/api/commands/shipment.create",
            { timeout: 12000 },
          ),
          shipDrawer.getByRole("button", { name: "确认发货" }).click(),
        ]);
        assert.strictEqual(shipResp.status(), 200);
        await shipDrawer
          .getByRole("button", { name: "查看物流轨迹" })
          .first()
          .waitFor({ state: "visible", timeout: 12000 });

        // In detail view inside the same drawer, view merchant-side simulated logistics timeline
        await shipDrawer
          .getByRole("button", { name: "查看物流轨迹" })
          .first()
          .click();
        const merchantTrackBox = shipDrawer.locator(".merchant-tracking-box");
        await merchantTrackBox.waitFor({ timeout: 8000 });
        await merchantTrackBox
          .locator(".merchant-tracking-sandbox")
          .waitFor({ timeout: 8000 });
        assert(
          (await merchantTrackBox.locator("li").count()) >= 3,
          "商家端应展示不少于3个模拟物流轨迹节点",
        );
        await merCtx.close();

        // 4. Buyer opens #market/buyer/orders -> views simulated tracking modal with explicit sandbox badge
        const buyCtx2 = await createAuthedContext(browser, fx.buyer1.token);
        const buyPage2 = await buyCtx2.newPage();
        await buyPage2.goto(`${server.baseUrl}/console/#market/buyer/orders`, {
          waitUntil: "networkidle",
        });
        const orderCard = buyPage2
          .locator(".sf-order-card")
          .filter({ hasText: issuedTrackingNo })
          .first();
        await orderCard.waitFor({ timeout: 10000 });
        await orderCard.getByRole("button", { name: "物流轨迹" }).click();

        const trackDialog = buyPage2.getByRole("dialog", {
          name: "物流轨迹详情",
        });
        await trackDialog.waitFor({ timeout: 8000 });
        await trackDialog
          .locator(".sf-sandbox-tracking-banner")
          .waitFor({ timeout: 8000 });
        assert(
          (await trackDialog.locator(".sf-tracking-timeline li").count()) >= 3,
          "买家端物流轨迹弹窗应展示多节点模拟物流轨迹",
        );
        await buyCtx2.close();

        // 5. Verify WeChat Shipping Sandbox Sync (SIMULATOR) -> run-jobs -> visible in Platform Finance UI
        const wxQuote = await apiCmd(
          server.baseUrl,
          "checkout.preview",
          {
            selections: [{ listingId: fx.skuA.id, quantity: 3 }],
            delivery: {
              method: "SHIP",
              receiver: "微信发货同步测试",
              phone: "13700001111",
              address: "杭州市滨江区江南大道100号",
            },
          },
          fx.buyer2.token,
        );
        const wxOrder = await apiCmd(
          server.baseUrl,
          "order.place",
          { checkoutQuoteId: wxQuote.id },
          fx.buyer2.token,
        );
        await payOrderViaSimulator(server.baseUrl, wxOrder.id, fx.buyer2.token);
        const wbRes = await apiReq(
          server.baseUrl,
          "POST",
          "/api/waybills/issue",
          {
            merchantId: fx.selfMerchant.id,
            orderId: wxOrder.id,
            carrierCode: "ZTO",
          },
          fx.selfSeller.token,
        );
        assert(
          wbRes.provider === "SIMULATOR" && wbRes.trackingNo.startsWith("ZTO"),
          "中通电子面单沙箱应返回 ZTO 运单号",
        );
        const wxShipment = await apiCmd(
          server.baseUrl,
          "shipment.create",
          {
            orderId: wxOrder.id,
            carrier: "中通快递",
            carrierCode: "ZTO",
            trackingNo: wbRes.trackingNo,
            quantities: { [wxOrder.lines[0].lineId]: 3 },
            pickupLocation: "",
            pickupExpiresAt: null,
          },
          fx.selfSeller.token,
        );
        const jobRes = await apiReq(
          server.baseUrl,
          "POST",
          "/api/admin/run-jobs",
          {},
          fx.adminToken,
        );
        const sweep = jobRes.wechatShippingSweep;
        assert(Number.isInteger(sweep?.synced) && sweep.synced >= 0);
        assert.strictEqual(sweep.failed, 0);
        // The scheduled worker can claim this package before the manual sweep.
        const syncId = `wxship_${wxShipment.id}`;
        const readShipmentReceipt = () =>
          apiReq(server.baseUrl, "GET", `/api/resources/wechatShipping/${syncId}`, undefined, fx.finance.token);
        const deadline = Date.now() + 8000;
        let receipt = await readShipmentReceipt();
        while (receipt.state === "PENDING" && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          receipt = await readShipmentReceipt();
        }
        assert.strictEqual(receipt.id, syncId);
        assert.strictEqual(receipt.orderId, wxOrder.id);
        assert.strictEqual(receipt.shipmentId, wxShipment.id);
        assert.strictEqual(receipt.trackingNo, wbRes.trackingNo);
        assert.strictEqual(receipt.state, "SYNCED");
        assert.strictEqual(receipt.attempts, 1);
        assert.match(receipt.providerTraceId, /^SIM_WXS_[0-9a-f]+$/);
        await apiReq(server.baseUrl, "POST", "/api/admin/run-jobs", {}, fx.adminToken);
        assert.deepStrictEqual(await readShipmentReceipt(), receipt, "重复执行作业必须保留同一包裹的原始回执");

        await finPage.goto(`${server.baseUrl}/console/#platform`, {
          waitUntil: "networkidle",
        });
        await finPage.getByRole("button", { name: /财务与对账/ }).click();
        await finPage.getByRole("button", { name: /微信发货同步/ }).click();
        // This finance page was opened for bank verification before this package existed.
        const [shippingList] = await Promise.all([
          finPage.waitForResponse((response) => {
            const url = new URL(response.url());
            return url.pathname === "/api/query" && url.searchParams.get("view") === "wechatShipping";
          }, { timeout: 8000 }),
          finPage.getByRole("button", { name: "刷新账单" }).click(),
        ]);
        assert.strictEqual(shippingList.status(), 200);
        const pageData = (await shippingList.json()).data;
        const listedReceipt = pageData.items.find((item) => item.id === syncId);
        assert.deepStrictEqual(listedReceipt, receipt, "财务列表与包裹详情必须展示同一回执");
        await finPage
          .locator(".finance-sandbox-banner")
          .waitFor({ timeout: 8000 });
        const receiptRow = finPage.locator(".finance-wxship-table .data-tr")
          .filter({ hasText: wbRes.trackingNo })
          .filter({ has: finPage.getByText(receipt.providerTraceId, { exact: true }) });
        await receiptRow.getByText("已同步", { exact: true }).waitFor({ timeout: 8000 });
        assert.strictEqual(await receiptRow.count(), 1);
        await finCtx.close();

        return {
          bankOrderId,
          issuedTrackingNo,
          wxOrderId: wxOrder.id,
          wxShipmentId: wxShipment.id,
          wxProviderTraceId: receipt.providerTraceId,
          wxReceiptVersion: receipt.version,
          manualSweepSynced: sweep.synced,
        };
      },
    );

    // =========================================================================
    // B010: TX-00 Commit-ACK-Lost Real Browser Reload Recovery + Zero-PII Audit
    // =========================================================================
    await runCase(
      "B010",
      "TX-00 下单提交 ACK 丢失后 F5 刷新只读回执恢复：零 PII 持久化、防重互斥、直达收银台且订单数严格守恒",
      async () => {
        const txBuyerLogin = `tx10_${Date.now().toString(36)}`;
        const txBuyer = await apiReq(server.baseUrl, "POST", "/api/auth/register", {
          login: txBuyerLogin,
          password: "TxBrowserPass#1234",
        });

        const ctx = await createAuthedContext(browser, txBuyer.token);
        const page = await ctx.newPage();

        let committedOrderId = "";
        let interceptedPlaceOnce = false;
        await page.route("**/api/commands/order.place", async (route) => {
          if (!interceptedPlaceOnce) {
            interceptedPlaceOnce = true;
            const realResp = await route.fetch();
            assert.strictEqual(realResp.status(), 200, "服务端真实提交应返回 200 COMMITTED");
            const payload = await realResp.json();
            assert.strictEqual(payload.txOutcome, "COMMITTED", "服务端应返回权威 txOutcome=COMMITTED");
            committedOrderId = payload.data.id;
            // Drop HTTP response before browser receives ACK
            await route.abort("failed");
            return;
          }
          await route.continue();
        });

        await page.goto(
          `${server.baseUrl}/console/#market/product/${encodeURIComponent(fx.skuA.id)}`,
          { waitUntil: "networkidle" },
        );
        await page.getByRole("button", { name: "立即订购" }).click();
        const dialog = page.getByRole("dialog", { name: "确认订单" });
        await dialog.waitFor({ timeout: 8000 });

        const textInputs = dialog.locator(
          "input:not([type='radio']):not([type='checkbox']):not([type='file'])",
        );
        await textInputs.nth(0).fill("陈保密");
        await textInputs.nth(1).fill("13957106688");
        await textInputs.nth(2).fill("杭州市滨江区机密园区888号");
        await textInputs.nth(2).blur();

        const submitBtn = dialog.getByRole("button", { name: "提交订单" });
        await submitBtn.waitFor({ timeout: 8000 });
        await submitBtn.click();

        // Modal MUST lock into UNKNOWN recovery panel and disable new submit
        await dialog.locator('[data-testid="checkout-unknown-panel"]').waitFor({ timeout: 8000 });
        const lockedBtn = dialog.getByRole("button", { name: "请先核对原订单" });
        assert.strictEqual(await lockedBtn.isDisabled(), true, "UNKNOWN 状态下必须禁止重复提交");

        // Zero-PII localStorage audit
        const storedHandles = await page.evaluate(() => {
          const out = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith("yifulu.market.txHandle.v2.")) {
              out.push({ key: k, value: localStorage.getItem(k) || "" });
            }
          }
          return out;
        });
        assert.strictEqual(storedHandles.length, 1, "localStorage 应仅存在 1 条按 key 隔离的恢复句柄");
        const rawHandle = storedHandles[0].value;
        assert(rawHandle.length < 400, `恢复句柄必须精简 (<400B)，实际 ${rawHandle.length}`);
        for (const pii of ["陈保密", "13957106688", "机密园区888号", "serializedBody"]) {
          assert.strictEqual(rawHandle.includes(pii), false, `禁止持久化 PII/请求体: ${pii}`);
        }

        // Remove fault route, track post-reload traffic, and execute real page reload!
        await page.unroute("**/api/commands/order.place");
        const postReloadPlaces = [];
        const postReloadReceipts = [];
        let postReloadMeError = false;
        let postReloadHealthError = false;
        let postReloadPageError = false;
        page.on("request", (req) => {
          const u = new URL(req.url());
          if (u.pathname === "/api/commands/order.place") postReloadPlaces.push(u.pathname);
          if (u.pathname === "/api/command-receipts") postReloadReceipts.push(u.search);
        });
        page.on("response", (resp) => {
          const u = new URL(resp.url());
          if (u.pathname === "/api/me" && resp.status() >= 400) postReloadMeError = true;
          if (u.pathname === "/api/health" && resp.status() >= 400) postReloadHealthError = true;
        });
        page.on("pageerror", () => {
          postReloadPageError = true;
        });

        await page.reload({ waitUntil: "networkidle" });
        const banner = page.locator('[data-testid="storefront-tx-recovery-banner"]');
        try {
          await banner.waitFor({ timeout: 10000 });
        } catch (waitErr) {
          const diag = await page
            .evaluate(() => {
              let handles = 0;
              for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                if (k && k.startsWith("yifulu.market.txHandle.v2.")) handles++;
              }
              return {
                hasToken: Boolean(sessionStorage.getItem("yifulu.market.console.token")),
                handles,
                hasStorefront: Boolean(document.querySelector(".sf-root")),
                hasBannerNode: Boolean(document.querySelector('[data-testid="storefront-tx-recovery-banner"]')),
                hasUserMenu: Boolean(document.querySelector(".sf-header-wrap")) && document.body.innerText.includes("退出"),
              };
            })
            .catch(() => null);
          const tags = [];
          if (postReloadMeError) tags.push("B010_ME_ERROR");
          if (postReloadHealthError) tags.push("B010_HEALTH_ERROR");
          if (postReloadPageError) tags.push("B010_PAGE_ERROR");
          if (diag) {
            if (!diag.hasToken) tags.push("B010_NO_TOKEN");
            if (diag.handles === 0) tags.push("B010_NO_HANDLE");
            if (!diag.hasStorefront) tags.push("B010_NOT_STOREFRONT");
            if (diag.hasStorefront && !diag.hasUserMenu) tags.push("B010_NO_USER");
            if (diag.hasBannerNode) tags.push("B010_BANNER_HIDDEN");
          }
          if (tags.length > 0 && waitErr instanceof Error) {
            waitErr.message = `${waitErr.message} [${tags.join(",")}]`;
            if (waitErr.stack) waitErr.stack = `${waitErr.stack}\n[${tags.join(",")}]`;
          }
          throw waitErr;
        }

        // Collapsing banner MUST keep handle persisted and render persistent pill
        await page.locator('[data-testid="storefront-tx-collapse-btn"]').click();
        const pill = page.locator('[data-testid="storefront-tx-recovery-pill"]');
        await pill.waitFor({ timeout: 5000 });
        await pill.click();
        await banner.waitFor({ timeout: 5000 });

        // Click read-only verify -> recovers committed order via GET /api/command-receipts and opens Cashier
        await page.locator('[data-testid="storefront-tx-verify-btn"]').click();
        await page.getByRole("dialog", { name: "订单收银台" }).waitFor({ timeout: 10000 });

        assert(postReloadReceipts.length >= 1, "刷新恢复必须调用只读 GET /api/command-receipts");
        assert.strictEqual(postReloadPlaces.length, 0, "只读回执恢复绝不可再次发起 POST /api/commands/order.place");

        const remainingHandles = await page.evaluate(() => {
          let count = 0;
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith("yifulu.market.txHandle.v2.")) count++;
          }
          return count;
        });
        assert.strictEqual(remainingHandles, 0, "确认成交后应 CAS 清理该条恢复句柄");

        const orders = (
          await apiReq(server.baseUrl, "GET", "/api/query?view=orders&scope=buyer", undefined, txBuyer.token)
        ).items;
        assert.strictEqual(orders.length, 1, "服务端必须严格仅存在 1 笔订单（守恒）");
        assert.strictEqual(orders[0].id, committedOrderId);

        await ctx.close();
        return {
          committedOrderId,
          handleBytes: rawHandle.length,
          postReloadReceipts: postReloadReceipts.length,
          postReloadPlaces: postReloadPlaces.length,
          finalOrderCount: orders.length,
        };
      },
    );

    // =========================================================================
    // B011: TX-00 Dual-Tab Concurrent fromCart=true Conservation
    // =========================================================================
    await runCase(
      "B011",
      "TX-00 双标签页同进货车并发提交守恒：服务端事务锁阻断重复成单，胜方进收银台、败方按权威 REJECTED 干净解锁",
      async () => {
        const txBuyer11Login = `tx11_${Date.now().toString(36)}`;
        const txBuyer11 = await apiReq(server.baseUrl, "POST", "/api/auth/register", {
          login: txBuyer11Login,
          password: "TxBrowserPass#1234",
        });
        await apiCmd(
          server.baseUrl,
          "cart.batchChange",
          { items: [{ listingId: fx.skuA.id, quantity: 2, selected: true }] },
          txBuyer11.token,
        );

        const ctx = await createAuthedContext(browser, txBuyer11.token);
        const tab1 = await ctx.newPage();
        const tab2 = await ctx.newPage();

        async function openCartCheckoutReady(tab, receiverName) {
          await tab.goto(`${server.baseUrl}/console/#market`, { waitUntil: "networkidle" });
          await tab.locator(".sf-cart-trigger, button:has-text('进货单')").first().click();
          await tab.locator(".sf-cart-drawer").waitFor({ timeout: 8000 });
          await tab
            .locator(".sf-cart-group-card")
            .filter({ hasText: "封箱胶带" })
            .getByRole("button", { name: "去结算" })
            .click();
          const dlg = tab.getByRole("dialog", { name: "确认订单" });
          await dlg.waitFor({ timeout: 8000 });
          await dlg.locator('input[placeholder*="姓名"], input').first().waitFor({ timeout: 8000 });
          const inputs = dlg.locator(
            "input:not([type='radio']):not([type='checkbox']):not([type='file'])",
          );
          if ((await inputs.count()) >= 3) {
            await inputs.nth(0).fill(receiverName);
            await inputs.nth(1).fill("13800138111");
            await inputs.nth(2).fill("杭州市西湖区双标签页并发测试路1号");
            await inputs.nth(2).blur();
          }
          const btn = dlg.getByRole("button", { name: "提交订单" });
          await btn.waitFor({ timeout: 8000 });
          return { dlg, btn };
        }

        const r1 = await openCartCheckoutReady(tab1, "双标签一");
        const r2 = await openCartCheckoutReady(tab2, "双标签二");

        // Fire both tabs' order.place simultaneously!
        const placeResponses = [];
        const recordResp = (resp) => {
          if (new URL(resp.url()).pathname === "/api/commands/order.place") {
            placeResponses.push(resp.status());
          }
        };
        tab1.on("response", recordResp);
        tab2.on("response", recordResp);

        await Promise.all([r1.btn.click(), r2.btn.click()]);

        // Wait until one tab lands on Cashier AND both concurrent order.place responses settle
        await Promise.race([
          tab1.getByRole("dialog", { name: "订单收银台" }).waitFor({ timeout: 10000 }),
          tab2.getByRole("dialog", { name: "订单收银台" }).waitFor({ timeout: 10000 }),
        ]);
        const settleDeadline = Date.now() + 10000;
        while (placeResponses.length < 2 && Date.now() < settleDeadline) {
          await new Promise((r) => setTimeout(r, 50));
        }
        assert.strictEqual(placeResponses.length, 2, `并发提交应收到 2 次 order.place 响应，实际 ${placeResponses.length}`);
        await tab1.waitForFunction(
          () => {
            for (let i = 0; i < localStorage.length; i++) {
              const k = localStorage.key(i);
              if (k && k.startsWith("yifulu.market.txHandle.v2.")) return false;
            }
            return true;
          },
          undefined,
          { timeout: 5000 },
        );

        const orders = (
          await apiReq(server.baseUrl, "GET", "/api/query?view=orders&scope=buyer", undefined, txBuyer11.token)
        ).items;
        assert.strictEqual(orders.length, 1, "双标签页并发提交同一进货车商品，服务端必须严格仅生成 1 笔订单");

        const cartAfter = await apiReq(server.baseUrl, "GET", "/api/cart", undefined, txBuyer11.token);
        assert.strictEqual((cartAfter.items || []).length, 0, "进货车商品应已精准扣减至 0");

        const leakedHandles = await tab1.evaluate(() => {
          let count = 0;
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith("yifulu.market.txHandle.v2.")) count++;
          }
          return count;
        });
        assert.strictEqual(leakedHandles, 0, "胜方 COMMITTED 与败方 REJECTED 均应干净释放句柄，不留存脏 UNKNOWN");

        await ctx.close();
        return {
          placeResponses,
          finalOrderCount: orders.length,
          leakedHandles,
        };
      },
    );
  } catch (err) {
    await run.failure("runner-failed", err);
    throw err;
  } finally {
    const alreadyFailed = run.failed;
    try {
      await run.cleanup();
    } catch (err) {
      if (!alreadyFailed) throw err;
      console.error("Additional browser cleanup failure");
    }
  }

  if (run.interrupted) throw Error("Parent stopped the run");
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const summary = {
    passed,
    failed,
    exit_code: failed === 0 ? 0 : 1,
    mode: useSpringMysql ? "spring-mysql" : "spawn",
    commit: gitHead(),
    dirty: gitDirty(),
    startedAt: STARTED_AT,
    finishedAt: new Date().toISOString(),
    environment: useSpringMysql
      ? `Real Headless Chrome Browser (Playwright) against live Spring Boot fat-jar (${server.fatJar}) + HikariCP + Flyway + MySQL 8 (JdbcUnitOfWork with AES-256-GCM PII encryption, PII_ALLOW_PLAINTEXT_READ=false). Covers Buyer Storefront, Merchant Workbench, Dropship Supplier Portal, and Platform/Finance Console.`
      : "Real Headless Chrome Browser (Playwright) against live spawned LocalServer + FileUnitOfWork. Covers Buyer Storefront, Merchant Workbench, Dropship Supplier Portal, and Platform/Finance Console.",
    checks,
  };
  const targetSummaryFile = useSpringMysql
    ? SPRING_MYSQL_SUMMARY_FILE
    : SPAWN_SUMMARY_FILE;
  fs.writeFileSync(targetSummaryFile, JSON.stringify(summary, null, 2), "utf8");
  console.log(`BROWSER_E2E_RESULT passed=${passed} failed=${failed}`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("Browser runner failed", describeFailure(err));
  process.exit(1);
});
