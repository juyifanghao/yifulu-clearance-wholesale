import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const E2E_DIR = path.resolve(__dirname, "..");
export const ADMIN_WEB_DIR = path.resolve(E2E_DIR, "..");
export const REPO_ROOT = path.resolve(ADMIN_WEB_DIR, "../..");

export const SESSION_TOKEN_STORAGE_KEY = "yifulu.market.console.token";

export const PNG_1X1_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF1kAAAAASUVORK5CYII=";
export const PNG_1X1_BUFFER = Buffer.from(PNG_1X1_BASE64, "base64");

export const GOLDEN_SUITE_MANIFEST = Object.freeze([
  Object.freeze({
    id: "G01",
    file: "01-buyer-storefront-checkout.mjs",
    slug: "buyer-storefront-checkout",
    title:
      "访问 #market（验证零 vendor-antd 加载）→ 买家登录 → 商品筛选与详情 SKU 矩阵 → 无状态 checkout.preview 与 expectedTotalCents 下单",
  }),
  Object.freeze({
    id: "G02",
    file: "02-merchant-publish-and-pricing.mjs",
    slug: "merchant-publish-and-pricing",
    title:
      "商家登录 → 千牛橙商家后台（#merchant）→ 尾货清仓发布与批发阶梯价/混批策略配置",
  }),
  Object.freeze({
    id: "G03",
    file: "03-fulfillment-waybill-and-pickup.mjs",
    slug: "fulfillment-waybill-and-pickup",
    title:
      "电子面单履约发货 + 门店自提 8 位码核销（独立于 PICKUP_SECRET）与发货状态同步",
  }),
  Object.freeze({
    id: "G04",
    file: "04-aftersales-refund-reconciliation.mjs",
    slug: "aftersales-refund-reconciliation",
    title:
      "买家发起售后 → 商家审核请款 → 平台财务 Maker-Checker 退款执行与对账视图校验",
  }),
  Object.freeze({
    id: "G05",
    file: "05-platform-governance-and-rbac.mjs",
    slug: "platform-governance-and-rbac",
    title:
      "平台飞书蓝后台仪表盘 + 商家入驻审批 + 静态角色权限矩阵只读查看与成员角色绑定",
  }),
]);

export function normalizeBaseUrl(rawUrl) {
  const trimmed = String(rawUrl ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) {
    throw new Error("BASE_URL is empty; set BASE_URL=http://127.0.0.1:8080 or pass --simulate");
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid BASE_URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported BASE_URL protocol (${parsed.protocol}): ${rawUrl}`);
  }
  return trimmed;
}

export function resolveBrowserExecutable({
  env = process.env,
  platform = process.platform,
  existsSync = fs.existsSync,
} = {}) {
  if (env.CHROME_EXECUTABLE_PATH && existsSync(env.CHROME_EXECUTABLE_PATH)) {
    return env.CHROME_EXECUTABLE_PATH;
  }
  const candidates =
    platform === "win32"
      ? [
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
          "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
        ]
      : platform === "darwin"
        ? [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
          ]
        : [
            "/usr/bin/google-chrome",
            "/usr/bin/google-chrome-stable",
            "/usr/bin/chromium-browser",
            "/usr/bin/chromium",
            "/usr/bin/microsoft-edge",
          ];
  for (const exe of candidates) {
    if (existsSync(exe)) return exe;
  }
  return undefined;
}

export function loadPlaywrightCore() {
  const require = createRequire(import.meta.url);
  const candidates = [
    process.env.PLAYWRIGHT_MODULE_PATH,
    path.join(ADMIN_WEB_DIR, "node_modules/playwright-core"),
    "playwright-core",
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch {
      // try next
    }
  }
  throw new Error("Unable to resolve playwright-core from clients/admin-web/node_modules");
}

export async function launchHeadlessBrowser({ headless = true } = {}) {
  const { chromium } = loadPlaywrightCore();
  const executablePath = resolveBrowserExecutable();
  return chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless,
  });
}

export function rawHttpRequest(baseUrl, method, urlPath, { body, headers = {}, timeoutMs = 15_000 } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, `${normalizeBaseUrl(baseUrl)}/`);
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), "utf8") : null;
    const reqHeaders = { Accept: "application/json", ...headers };
    if (payload) {
      reqHeaders["Content-Type"] = "application/json";
      reqHeaders["Content-Length"] = String(payload.length);
    }
    const transport = url.protocol === "https:" ? https : http;
    const req = transport.request(
      url,
      { method, headers: reqHeaders, timeout: timeoutMs },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed = text;
          try {
            parsed = text ? JSON.parse(text) : {};
          } catch {
            // keep raw text
          }
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            text,
            raw: parsed,
            body:
              parsed && typeof parsed === "object" && "data" in parsed
                ? parsed.data
                : parsed,
          });
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error(`HTTP timeout: ${method} ${urlPath}`)));
    if (payload) req.write(payload);
    req.end();
  });
}

export async function apiRequest(
  baseUrl,
  method,
  urlPath,
  { body, token, idempotencyKey, expectedStatus = 200 } = {},
) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (idempotencyKey ?? (method === "POST" ? crypto.randomUUID() : undefined)) {
    headers["Idempotency-Key"] = idempotencyKey ?? crypto.randomUUID();
  }
  const res = await rawHttpRequest(baseUrl, method, urlPath, { body, headers });
  if (expectedStatus !== null && res.status !== expectedStatus) {
    throw new Error(
      `${method} ${urlPath} expected HTTP ${expectedStatus}, got ${res.status}: ${JSON.stringify(res.raw)}`,
    );
  }
  return res.body;
}

export async function apiCommand(baseUrl, commandName, payload, token, expectedStatus = 200) {
  return apiRequest(baseUrl, "POST", `/api/commands/${commandName}`, {
    body: payload,
    token,
    idempotencyKey: crypto.randomUUID(),
    expectedStatus,
  });
}

export async function resolveConsoleEntryPrefix(baseUrl) {
  const normalized = normalizeBaseUrl(baseUrl);
  try {
    const probe = await rawHttpRequest(normalized, "GET", "/console/index.html", {
      headers: { Accept: "text/html" },
      timeoutMs: 5_000,
    });
    const contentType = String(probe.headers["content-type"] ?? "");
    if (probe.status === 200 && contentType.includes("text/html")) {
      return `${normalized}/console/`;
    }
  } catch {
    // fall back to root
  }
  return `${normalized}/`;
}

export function buildConsoleUrl(entryPrefix, hash = "#market") {
  const cleanHash = hash.startsWith("#") ? hash : `#${hash}`;
  return `${entryPrefix}${cleanHash}`;
}

export function createPageGuardState() {
  return {
    consoleErrors: [],
    pageErrors: [],
    server5xxResponses: [],
    loadedScriptUrls: [],
  };
}

export function attachPageGuards(page, state = createPageGuardState()) {
  page.on("pageerror", (err) => {
    state.pageErrors.push(String(err?.stack || err?.message || err));
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const text = msg.text();
      if (!text.includes("favicon.ico")) {
        state.consoleErrors.push(text);
      }
    }
  });
  page.on("response", (resp) => {
    const url = resp.url();
    const status = resp.status();
    const req = resp.request();
    if (req.resourceType() === "script" || /\.m?js(?:\?|$)/i.test(url)) {
      state.loadedScriptUrls.push(url);
    }
    if (status >= 500) {
      let pathname = url;
      try {
        pathname = new URL(url).pathname;
      } catch {
        // keep raw
      }
      state.server5xxResponses.push(`${req.method()} ${pathname} -> ${status}`);
    }
  });
  return state;
}

export function assertZeroVendorAntdLoaded(guardState, label = "#market") {
  assert.ok(
    guardState.loadedScriptUrls.length > 0,
    `${label}: expected at least 1 script bundle to load on storefront`,
  );
  const offending = guardState.loadedScriptUrls.filter((u) => /vendor-antd/i.test(u));
  assert.deepEqual(
    offending,
    [],
    `${label}: storefront must load ZERO vendor-antd chunks before auth/backoffice entry, found: ${offending.join(", ")}`,
  );
}

export function assertPageClean(guardState, label = "E2E page") {
  assert.deepEqual(
    guardState.pageErrors,
    [],
    `${label}: uncaught pageerror detected: ${guardState.pageErrors.join(" | ")}`,
  );
  assert.deepEqual(
    guardState.server5xxResponses,
    [],
    `${label}: HTTP 5xx response detected: ${guardState.server5xxResponses.join(" | ")}`,
  );
  assert.deepEqual(
    guardState.consoleErrors,
    [],
    `${label}: browser console.error detected: ${guardState.consoleErrors.join(" | ")}`,
  );
}

export async function openTrackedContext(
  browser,
  { token = "", viewport = { width: 1440, height: 920 } } = {},
) {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  if (token) {
    await context.addInitScript(
      ([key, tok]) => {
        window.sessionStorage.setItem(key, tok);
      },
      [SESSION_TOKEN_STORAGE_KEY, token],
    );
  }
  const trackedPages = [];
  return {
    context,
    async newPage() {
      const page = await context.newPage();
      const guards = attachPageGuards(page);
      trackedPages.push({ page, guards });
      return { page, guards };
    },
    assertClean(label) {
      for (const [idx, entry] of trackedPages.entries()) {
        assertPageClean(entry.guards, `${label}#page${idx + 1}`);
      }
    },
    async close() {
      await context.close();
    },
  };
}

const KNOWN_FAULT_MARKERS = [
  "Timeout",
  "ERR_CONNECTION_REFUSED",
  "ECONNREFUSED",
  "ECONNRESET",
  "ERR_ASSERTION",
  "Target page, context or browser has been closed",
  "ENOENT",
];

export function describeE2eFailure(err) {
  const stack = String(err?.stack || err);
  const locations = [...stack.matchAll(/(?:\.mjs|\.cjs):(\d{1,6}:\d{1,5})/g)]
    .slice(0, 3)
    .map((m) => m[1]);
  return {
    markers: KNOWN_FAULT_MARKERS.filter((m) => stack.includes(m)),
    runnerLocations: locations,
  };
}

export function probeLoopbackListener(port) {
  if (!port) return Promise.resolve("not-assigned");
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    const finish = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(350, () => finish("timeout"));
    socket.once("connect", () => finish("accepted"));
    socket.once("error", (err) => finish(err.code === "ECONNREFUSED" ? "refused" : "error"));
  });
}

export class SupervisorCheckpoint {
  constructor({ mode, resultsDir, supervisorId, port }) {
    this.mode = mode;
    this.port = port || null;
    this.supervised = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(supervisorId ?? ""));
    this.file = path.join(
      resultsDir,
      `browser-${mode}-failure-${this.supervised ? supervisorId : crypto.randomUUID()}.json`,
    );
    this.events = [];
    this.failed = false;
    this.browser = null;
    this.mark("node-start");
  }

  attachBrowser(browser) {
    this.browser = browser;
    this.mark("browser-connected");
    browser.once("disconnected", () => this.mark("browser-disconnected"));
  }

  mark(event, fields = {}) {
    const entry = { at: new Date().toISOString(), event, ...fields };
    this.events.push(entry);
    if (this.failed || this.supervised) this.save();
    return entry;
  }

  async beginCase(caseId) {
    this.caseId = caseId;
    if (this.supervised) {
      this.lastCaseStart = {
        at: new Date().toISOString(),
        caseId,
        exitCode: null,
        signal: null,
        browserConnected: this.browser ? this.browser.isConnected() : false,
        listener: await probeLoopbackListener(this.port),
      };
      this.save();
    }
  }

  async recordFailure(event, err) {
    this.failed = true;
    const entry = this.mark(event, {
      caseId: this.caseId ?? null,
      exitCode: null,
      signal: null,
      browserConnected: this.browser ? this.browser.isConnected() : null,
      ...(err ? { failure: describeE2eFailure(err) } : {}),
    });
    entry.listener = await probeLoopbackListener(this.port);
    this.save();
  }

  save() {
    if (!this.failed && !this.supervised) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const payload = {
        mode: this.mode,
        nodePid: process.pid,
        port: this.port,
        lastCaseStart: this.lastCaseStart,
        events: this.events,
      };
      fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(payload, null, 2), "utf8");
      fs.renameSync(`${this.file}.tmp`, this.file);
    } catch {
      // avoid masking test failure
    }
  }
}
