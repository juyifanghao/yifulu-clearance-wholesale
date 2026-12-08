"use strict";
/**
 * 视觉基线专用本地宿主启动与演示种子准备器。
 *
 * 约定与隔离：
 * - 复用 clients/admin-web/node_modules/playwright-core 与 live-behavioral-e2e.cjs 相同的 Chrome 探测逻辑；
 * - 默认使用专属端口 18084 与 worktree 专属数据目录 runtime-data/phase0-visual-baseline/（不入库）；
 * - 复用 tools/seed_demo.py 的混合 B2B 演示种子（幂等可重入），并自动登录各角色获取运行期 Token 与样本 ID。
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "../..");
const DEFAULT_FIXTURE_SNAPSHOT_DIR = path.join(
  __dirname,
  "fixtures",
  "seed-snapshot",
);
const ALLOWED_CATEGORIES =
  "GENERAL,HARDWARE,APPAREL,OFFICE,PACKAGING,EQUIPMENT,DISPLAY";
// 仅用于离线视觉基线测试夹具（LIVE_MODE=false），绝非生产凭据
const VISUAL_FIXTURE_BOOTSTRAP = Object.freeze({
  adminLogin: "market_admin",
  adminPassword: "YfVisualFixture!2026",
  pickupSecret:
    "visual-baseline-fixture-pickup-secret-00000000000000000000000000",
});
const SNAPSHOT_FILES_TO_KEEP = [
  "local-database.json",
  "wechat-pay-simulator.json",
  "fixture-meta.json",
  "private-evidence",
];

const PII_ENVELOPE_ALGORITHM = "AES-256-GCM";
const PII_ENVELOPE_VERSION = 1;
const PII_DEV_HMAC_CONTEXT = "market-pii-envelope-v1";
const PII_IV_BYTES = 12;
const PII_GCM_TAG_BYTES = 16;
const ISO_UTC_TIMESTAMP_RE =
  /\b20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\b/g;
const ISO_UTC_EXACT_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)?Z$/;
const ANCHOR_FACT_FIELDS = new Map([
  ["AuditEntry", ["occurredAt"]],
  ["PaymentOrder", ["paidAt", "prepayRequestedAt"]],
  ["TradeOrder", ["createdAt"]],
  ["PermissionRevision", ["updatedAt"]],
]);

function deriveDemoPassword(seedSecret, login) {
  const digest = crypto
    .createHmac("sha256", Buffer.from(seedSecret, "utf8"))
    .update(`yifulu-d7-demo-account:${login}`, "utf8")
    .digest();
  const token = digest.subarray(0, 12).toString("base64url");
  return `YfDemo!${token.slice(0, 12)}`;
}

function toShanghaiDate(input = Date.now()) {
  const date = input instanceof Date ? input : new Date(input);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const byType = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
}

function todayShanghaiDate(nowMs = Date.now()) {
  return toShanghaiDate(nowMs);
}

function daysBetweenIsoDates(fromDateStr, toDateStr) {
  const fromMs = Date.parse(`${fromDateStr}T00:00:00Z`);
  const toMs = Date.parse(`${toDateStr}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.round((toMs - fromMs) / 86400000);
}

function shiftIsoDateString(dateStr, dayDelta) {
  if (!dayDelta) return dateStr;
  const parsed = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return dateStr;
  return new Date(parsed + dayDelta * 86400000).toISOString().slice(0, 10);
}

function shiftIsoUtcString(isoStr, deltaMs) {
  if (!deltaMs || typeof isoStr !== "string") return isoStr;
  const match = ISO_UTC_EXACT_RE.exec(isoStr);
  if (!match) return isoStr;
  const ts = Date.parse(isoStr);
  if (!Number.isFinite(ts)) return isoStr;
  const shifted = new Date(ts + deltaMs).toISOString();
  const frac = match[2] || "";
  if (frac.length > 4) {
    return `${shifted.slice(0, -1)}${frac.slice(4)}Z`;
  }
  return shifted;
}

function shiftIsoTimestampsInString(text, deltaMs) {
  if (!deltaMs || typeof text !== "string") return text;
  return text.replace(ISO_UTC_TIMESTAMP_RE, (match) =>
    shiftIsoUtcString(match, deltaMs),
  );
}

function shiftIsoTimestampsInValue(val, deltaMs) {
  if (!deltaMs || val === null || val === undefined) return val;
  if (typeof val === "string") {
    return shiftIsoTimestampsInString(val, deltaMs);
  }
  if (Array.isArray(val)) {
    return val.map((item) => shiftIsoTimestampsInValue(item, deltaMs));
  }
  if (typeof val === "object") {
    const next = {};
    for (const [k, v] of Object.entries(val)) {
      next[k] = shiftIsoTimestampsInValue(v, deltaMs);
    }
    return next;
  }
  return val;
}

function derivePiiEnvelopeKey(pickupSecret) {
  if (typeof pickupSecret !== "string" || pickupSecret.length < 32) {
    throw new Error("PICKUP_SECRET 长度不足 32 字符，无法派生 PII 信封密钥");
  }
  return crypto
    .createHmac("sha256", Buffer.from(pickupSecret, "utf8"))
    .update(PII_DEV_HMAC_CONTEXT, "utf8")
    .digest();
}

function isPiiEnvelope(value) {
  return Boolean(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      value._enc === PII_ENVELOPE_ALGORITHM &&
      Number(value.v) === PII_ENVELOPE_VERSION &&
      typeof value.iv === "string" &&
      value.iv.length > 0 &&
      typeof value.ct === "string" &&
      value.ct.length > 0,
  );
}

function decryptPiiEnvelope(aggregateType, aggregateId, envelope, key) {
  if (!aggregateType || !aggregateId || !isPiiEnvelope(envelope)) {
    throw new Error(
      `非法 AES-256-GCM 聚合信封: ${aggregateType}:${aggregateId}`,
    );
  }
  const iv = Buffer.from(envelope.iv, "base64url");
  const ctWithTag = Buffer.from(envelope.ct, "base64url");
  if (iv.length !== PII_IV_BYTES || ctWithTag.length < PII_GCM_TAG_BYTES) {
    throw new Error(
      `AES-256-GCM 信封长度非法: ${aggregateType}:${aggregateId}`,
    );
  }
  const ciphertext = ctWithTag.subarray(0, ctWithTag.length - PII_GCM_TAG_BYTES);
  const authTag = ctWithTag.subarray(ctWithTag.length - PII_GCM_TAG_BYTES);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(`${aggregateType}:${aggregateId}`, "utf8"));
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
    "utf8",
  );
}

function encryptPiiEnvelope(
  aggregateType,
  aggregateId,
  plaintextJson,
  key,
  kid = "dev-derived",
) {
  if (!aggregateType || !aggregateId || typeof plaintextJson !== "string") {
    throw new Error(
      `重加密参数非法: ${aggregateType}:${aggregateId}`,
    );
  }
  const iv = crypto.randomBytes(PII_IV_BYTES);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`${aggregateType}:${aggregateId}`, "utf8"));
  const encrypted = Buffer.concat([
    cipher.update(plaintextJson, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  const ctWithTag = Buffer.concat([encrypted, authTag]);
  return {
    _enc: PII_ENVELOPE_ALGORITHM,
    v: PII_ENVELOPE_VERSION,
    kid,
    iv: iv.toString("base64url"),
    ct: ctWithTag.toString("base64url"),
  };
}

function detectDatabaseAnchorMs(dbPath, pickupSecret) {
  if (!fs.existsSync(dbPath)) return null;
  const db = JSON.parse(fs.readFileSync(dbPath, "utf8"));
  const aggregates = Array.isArray(db?.aggregates) ? db.aggregates : [];
  const key = pickupSecret ? derivePiiEnvelopeKey(pickupSecret) : null;
  let maxMs = null;

  for (const agg of aggregates) {
    const fields = ANCHOR_FACT_FIELDS.get(agg?.type);
    if (!fields) continue;
    let payload = agg.value;
    if (isPiiEnvelope(payload)) {
      if (!key) continue;
      payload = JSON.parse(decryptPiiEnvelope(agg.type, agg.id, payload, key));
    } else if (typeof payload === "string" && payload.includes('"_enc"')) {
      if (!key) continue;
      const env = JSON.parse(payload);
      if (isPiiEnvelope(env)) {
        payload = JSON.parse(decryptPiiEnvelope(agg.type, agg.id, env, key));
      }
    }
    if (!payload || typeof payload !== "object") continue;
    for (const field of fields) {
      const raw = payload[field];
      if (typeof raw !== "string") continue;
      const ts = Date.parse(raw);
      if (Number.isFinite(ts) && (maxMs === null || ts > maxMs)) {
        maxMs = ts;
      }
    }
  }
  return maxMs;
}

/**
 * 依据 AggregateEnvelopeCipher 标准协议（HMAC-SHA256 派生密钥 + AAD `${type}:${id}`）
 * 同步平移 local-database.json 中全部明文与 AES-256-GCM 密文聚合内的 ISO 时间戳。
 */
function shiftDatabaseTimestamps(dbPath, deltaMs, pickupSecret) {
  if (!deltaMs || !fs.existsSync(dbPath)) {
    return { encryptedShifted: 0, plaintextShifted: 0 };
  }
  const db = JSON.parse(fs.readFileSync(dbPath, "utf8"));
  const aggregates = Array.isArray(db?.aggregates) ? db.aggregates : [];
  const key = derivePiiEnvelopeKey(pickupSecret);
  let encryptedShifted = 0;
  let plaintextShifted = 0;

  for (const agg of aggregates) {
    if (!agg || agg.value === null || agg.value === undefined) continue;
    if (isPiiEnvelope(agg.value)) {
      const plaintext = decryptPiiEnvelope(agg.type, agg.id, agg.value, key);
      const shiftedPlain = shiftIsoTimestampsInString(plaintext, deltaMs);
      agg.value = encryptPiiEnvelope(
        agg.type,
        agg.id,
        shiftedPlain,
        key,
        agg.value.kid || "dev-derived",
      );
      encryptedShifted += 1;
    } else if (typeof agg.value === "string" && agg.value.includes('"_enc"')) {
      const env = JSON.parse(agg.value);
      if (isPiiEnvelope(env)) {
        const plaintext = decryptPiiEnvelope(agg.type, agg.id, env, key);
        const shiftedPlain = shiftIsoTimestampsInString(plaintext, deltaMs);
        agg.value = JSON.stringify(
          encryptPiiEnvelope(
            agg.type,
            agg.id,
            shiftedPlain,
            key,
            env.kid || "dev-derived",
          ),
        );
        encryptedShifted += 1;
      } else {
        agg.value = shiftIsoTimestampsInString(agg.value, deltaMs);
        plaintextShifted += 1;
      }
    } else {
      agg.value = shiftIsoTimestampsInValue(agg.value, deltaMs);
      plaintextShifted += 1;
    }
  }

  fs.writeFileSync(dbPath, JSON.stringify(db), "utf8");
  return { encryptedShifted, plaintextShifted };
}

function shiftIsoTimestampsInFile(filePath, deltaMs) {
  if (!deltaMs || !fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, "utf8");
  const shifted = shiftIsoTimestampsInString(raw, deltaMs);
  fs.writeFileSync(filePath, shifted, "utf8");
}

function computeTimeShiftPlan({
  dbAnchorMs,
  fixtureDateShanghai,
  nowMs = Date.now(),
  fixedTimeIso = "2026-12-05T02:00:00.000Z",
}) {
  const todayShanghai = toShanghaiDate(nowMs);
  const effectiveAnchorMs = Number.isFinite(dbAnchorMs) ? dbAnchorMs : nowMs - 10000;
  const dbAnchorDateShanghai = toShanghaiDate(effectiveAnchorMs);
  const fixedMs = Date.parse(fixedTimeIso);
  const baselineDateShanghai = Number.isFinite(fixedMs)
    ? toShanghaiDate(fixedMs)
    : dbAnchorDateShanghai;
  const metaDayShift = daysBetweenIsoDates(
    fixtureDateShanghai || dbAnchorDateShanghai,
    todayShanghai,
  );
  const dbDayShift = daysBetweenIsoDates(dbAnchorDateShanghai, todayShanghai);
  const needsShift =
    metaDayShift !== 0 || dbDayShift !== 0 || effectiveAnchorMs > nowMs - 2000;

  const shanghaiMidnightMs = Date.parse(`${todayShanghai}T00:00:00+08:00`);
  const elapsedSinceMidnight = nowMs - shanghaiMidnightMs;
  const waitBeforeShiftMs =
    needsShift && elapsedSinceMidnight >= 0 && elapsedSinceMidnight < 20000
      ? 20000 - elapsedSinceMidnight
      : 0;

  let liveAnchorMs = effectiveAnchorMs;
  let dbShiftMs = 0;
  if (needsShift) {
    const adjustedNowMs = nowMs + waitBeforeShiftMs;
    liveAnchorMs = adjustedNowMs - 10000;
    dbShiftMs = liveAnchorMs - effectiveAnchorMs;
  }

  const liveAnchorDateShanghai = toShanghaiDate(liveAnchorMs);
  const dayDeltaFromDbToBaseline = daysBetweenIsoDates(
    dbAnchorDateShanghai,
    baselineDateShanghai,
  );
  const baselineAnchorMs =
    effectiveAnchorMs + dayDeltaFromDbToBaseline * 86400000;
  const apiReverseShiftMs = baselineAnchorMs - liveAnchorMs;
  const paidByDayShiftDays = daysBetweenIsoDates(
    liveAnchorDateShanghai,
    baselineDateShanghai,
  );

  return {
    needsShift,
    todayShanghai,
    dbAnchorDateShanghai,
    liveAnchorDateShanghai,
    baselineDateShanghai,
    metaDayShift,
    dbDayShift,
    dayShift: dbDayShift || metaDayShift,
    dbAnchorMs: effectiveAnchorMs,
    liveAnchorMs,
    baselineAnchorMs,
    dbShiftMs,
    apiReverseShiftMs,
    paidByDayShiftDays,
    waitBeforeShiftMs,
  };
}

function normalizeApiResponseJson(
  json,
  { apiReverseShiftMs = 0, paidByDayShiftDays = 0 } = {},
) {
  if (!json || typeof json !== "object") return json;
  let result =
    apiReverseShiftMs !== 0
      ? shiftIsoTimestampsInValue(json, apiReverseShiftMs)
      : json;

  if (
    paidByDayShiftDays !== 0 &&
    result?.data?.paidByDay &&
    typeof result.data.paidByDay === "object" &&
    !Array.isArray(result.data.paidByDay)
  ) {
    const normalized = {};
    for (const [dayKey, val] of Object.entries(result.data.paidByDay)) {
      normalized[shiftIsoDateString(dayKey, paidByDayShiftDays)] = val;
    }
    result = {
      ...result,
      data: {
        ...result.data,
        paidByDay: normalized,
      },
    };
  }
  return result;
}

function syncSnapshotArtifacts(fromDir, toDir) {
  if (fs.existsSync(toDir)) {
    fs.rmSync(toDir, { recursive: true, force: true });
  }
  fs.mkdirSync(toDir, { recursive: true });
  for (const name of SNAPSHOT_FILES_TO_KEEP) {
    const src = path.join(fromDir, name);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(toDir, name);
    fs.cpSync(src, dst, { recursive: true });
  }
}

function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_MODULE_PATH,
    path.join(ROOT, "clients/admin-web/node_modules/playwright-core"),
    "playwright-core",
    "playwright",
  ].filter(Boolean);

  for (const modPath of candidates) {
    try {
      return require(modPath);
    } catch {
      // 尝试下一个候选路径
    }
  }
  throw new Error(
    "未找到 playwright-core / playwright 模块，请先运行 python tools/build_console.py 或在 clients/admin-web 执行 npm ci",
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

function isPortOpen(host, port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(350, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

function httpJson(baseUrl, method, urlPath, payload, token, extraHeaders = null) {
  return new Promise((resolve, reject) => {
    const target = new URL(urlPath, baseUrl);
    const bodyText = payload !== undefined ? JSON.stringify(payload) : null;
    const headers = { Accept: "application/json", ...(extraHeaders || {}) };
    if (bodyText !== null) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(bodyText);
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method,
        headers,
        timeout: 15000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed = null;
          try {
            parsed = text ? JSON.parse(text) : null;
          } catch {
            parsed = text;
          }
          const data =
            parsed && typeof parsed === "object" && "data" in parsed
              ? parsed.data
              : parsed;
          resolve({ status: res.statusCode || 0, raw: parsed, body: data });
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error(`HTTP 请求超时: ${method} ${urlPath}`)));
    if (bodyText !== null) req.write(bodyText);
    req.end();
  });
}

function ensureBuiltArtifacts(forceRebuild = false) {
  const py = process.platform === "win32" ? "python" : "python3";
  const entryClass = path.join(
    ROOT,
    ".build/com/yifulu/market/app/LocalServer.class",
  );
  if (forceRebuild || !fs.existsSync(entryClass)) {
    const res = spawnSync(py, [path.join(ROOT, "tools/verify.py")], {
      cwd: ROOT,
      stdio: "inherit",
    });
    if (res.status !== 0) {
      throw new Error("编译后端 .build 失败 (tools/verify.py)");
    }
  }
  const consoleIndex = path.join(
    ROOT,
    "market-app/src/main/resources/static/console/index.html",
  );
  if (forceRebuild || !fs.existsSync(consoleIndex)) {
    const nodeModulesOk = fs.existsSync(
      path.join(ROOT, "clients/admin-web/node_modules/playwright-core"),
    );
    const args = [path.join(ROOT, "tools/build_console.py")];
    if (nodeModulesOk) args.push("--skip-install");
    const res = spawnSync(py, args, { cwd: ROOT, stdio: "inherit" });
    if (res.status !== 0) {
      throw new Error("构建前端 static/console 失败 (tools/build_console.py)");
    }
  }
}

function loadOrCreateBootstrap(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const bootstrapFile = path.join(dataDir, "demo-bootstrap.json");
  let saved = {};
  if (fs.existsSync(bootstrapFile)) {
    try {
      saved = JSON.parse(fs.readFileSync(bootstrapFile, "utf8"));
    } catch {
      saved = {};
    }
  }
  const doc = {
    adminLogin: saved.adminLogin || VISUAL_FIXTURE_BOOTSTRAP.adminLogin,
    adminPassword:
      saved.adminPassword || VISUAL_FIXTURE_BOOTSTRAP.adminPassword,
    pickupSecret: saved.pickupSecret || VISUAL_FIXTURE_BOOTSTRAP.pickupSecret,
  };
  fs.writeFileSync(bootstrapFile, JSON.stringify(doc, null, 2) + "\n", "utf8");
  return doc;
}

/**
 * 为自营演示商家补充一条真实的自定义角色与员工授权绑定记录，
 * 确保 #merchant/permissions（merchant-permissions-data）展示真实非空的成员权限表。
 */
async function ensureMerchantStaffRoleBinding(baseUrl, seedDoc) {
  const accounts = seedDoc.accounts || [];
  const sellerSelf = accounts.find((acc) => acc.login === "demo_seller_self");
  if (!sellerSelf?.merchantId) return;

  const sellerToken = await loginRole(
    baseUrl,
    sellerSelf.login,
    sellerSelf.password,
  );
  const staffLogin = "demo_seller_self_staff";
  const staffPassword = "YfVisualStaff!2026";
  let staffUserId = "";
  const regRes = await httpJson(baseUrl, "POST", "/api/auth/register", {
    login: staffLogin,
    password: staffPassword,
  });
  if (regRes.status === 200 && regRes.body?.userId) {
    staffUserId = regRes.body.userId;
  } else {
    const loginRes = await httpJson(baseUrl, "POST", "/api/auth/login", {
      login: staffLogin,
      password: staffPassword,
    });
    if (loginRes.status === 200 && loginRes.body?.userId) {
      staffUserId = loginRes.body.userId;
    }
  }
  if (!staffUserId) {
    throw new Error("无法注册或登录商家员工视觉夹具账号 demo_seller_self_staff");
  }

  const rolesRes = await httpJson(
    baseUrl,
    "GET",
    `/api/query?view=roles&scope=merchant&merchantId=${encodeURIComponent(sellerSelf.merchantId)}`,
    undefined,
    sellerToken,
  );
  const existingRoles = Array.isArray(rolesRes.body?.items)
    ? rolesRes.body.items
    : [];
  let roleId = existingRoles.find((r) => r.code === "MERCHANT_OPS")?.id || "";
  if (!roleId) {
    const createRes = await httpJson(
      baseUrl,
      "POST",
      "/api/commands/role.create",
      {
        scopeType: "MERCHANT",
        scopeId: sellerSelf.merchantId,
        code: "MERCHANT_OPS",
        name: "店铺运营专员",
        permissions: [
          "merchant.wholesale.edit",
          "merchant.order.read",
          "merchant.order.ship",
          "merchant.quote.read",
        ],
      },
      sellerToken,
      { "Idempotency-Key": `visual-role-create-${sellerSelf.merchantId}` },
    );
    if (createRes.status !== 200 || !createRes.body?.id) {
      throw new Error(
        `创建商家视觉夹具角色失败: status=${createRes.status}, body=${JSON.stringify(createRes.raw)}`,
      );
    }
    roleId = createRes.body.id;
  }

  const bindRes = await httpJson(
    baseUrl,
    "POST",
    "/api/commands/role.binding",
    {
      scopeType: "MERCHANT",
      scopeId: sellerSelf.merchantId,
      roleId,
      userId: staffUserId,
      enabled: true,
    },
    sellerToken,
    { "Idempotency-Key": `visual-role-bind-${sellerSelf.merchantId}-${staffUserId}` },
  );
  if (bindRes.status !== 200) {
    throw new Error(
      `绑定商家视觉夹具员工角色失败: status=${bindRes.status}, body=${JSON.stringify(bindRes.raw)}`,
    );
  }
}

async function loginRole(baseUrl, login, password) {
  const res = await httpJson(baseUrl, "POST", "/api/auth/login", {
    login,
    password,
  });
  if (res.status !== 200 || !res.body?.token) {
    throw new Error(
      `演示账号 ${login} 登录失败: status=${res.status}, body=${JSON.stringify(res.raw)}`,
    );
  }
  return res.body.token;
}

async function resolveContextFixture(baseUrl, seedDoc, bootstrap = null) {
  const byLogin = new Map();
  for (const acc of seedDoc?.accounts || []) {
    byLogin.set(acc.login, acc);
  }

  const requiredRoles = [
    ["admin", "market_admin"],
    ["support", "demo_support"],
    ["reviewer", "demo_reviewer"],
    ["finance", "demo_finance"],
    ["sellerSelf", "demo_seller_self"],
    ["sellerFactory", "demo_seller_factory"],
    ["supplier", "demo_supplier_partner"],
    ["buyerShop", "demo_buyer_shop"],
    ["buyerPersonal", "demo_buyer_personal"],
  ];

  const tokens = {};
  const accounts = {};
  for (const [alias, login] of requiredRoles) {
    let acc = byLogin.get(login);
    if (!acc) {
      if (!bootstrap?.adminPassword) {
        throw new Error(`种子凭据文件中缺少账号: ${login}`);
      }
      const password =
        login === (bootstrap.adminLogin || "market_admin")
          ? bootstrap.adminPassword
          : deriveDemoPassword(bootstrap.adminPassword, login);
      acc = { login, password };
    }
    accounts[alias] = acc;
    tokens[alias] = await loginRole(baseUrl, acc.login, acc.password);
  }

  // 从目录接口读取稳定的商品与店铺 ID，避免硬编码随机主键
  const wholesaleRes = await httpJson(
    baseUrl,
    "GET",
    "/api/catalog?scene=WHOLESALE",
  );
  const clearanceRes = await httpJson(
    baseUrl,
    "GET",
    "/api/catalog?scene=CLEARANCE",
  );
  const wItems = Array.isArray(wholesaleRes.body?.items)
    ? wholesaleRes.body.items
    : [];
  const cItems = Array.isArray(clearanceRes.body?.items)
    ? clearanceRes.body.items
    : [];
  const cupItem =
    wItems.find((x) => x.spuId === "spu-pp-cup") || wItems[0] || cItems[0];
  if (!cupItem?.id) {
    throw new Error("未从 /api/catalog 查询到任何在售商品，无法录制商品详情页");
  }
  let selfMerchantId =
    accounts.sellerSelf?.merchantId ||
    wItems.find((x) => x.sellerType === "SELF_OPERATED")?.merchantId ||
    cupItem.merchantId;
  if (!selfMerchantId && tokens.sellerSelf) {
    const meRes = await httpJson(
      baseUrl,
      "GET",
      "/api/me",
      undefined,
      tokens.sellerSelf,
    );
    selfMerchantId = meRes.body?.merchants?.[0]?.id || cupItem.merchantId;
  }

  return {
    baseUrl,
    tokens,
    accounts,
    samples: seedDoc?.samples || {},
    ids: {
      productListingId: cupItem.id,
      selfMerchantId,
      clearanceListingId: cItems[0]?.id || cupItem.id,
    },
  };
}

async function spawnLocalServerProcess({
  host,
  port,
  dataDir,
  bootstrap,
  logPath,
}) {
  const logFd = fs.openSync(logPath, "a");
  const baseUrl = `http://${host}:${port}`;
  const env = {
    ...process.env,
    BIND_HOST: host,
    PORT: String(port),
    DATA_DIR: dataDir,
    WEB_DIR: path.join(ROOT, "market-app/src/main/resources/static"),
    STORE_BACKEND: "file",
    LIVE_MODE: "false",
    WECHAT_PAY_SIMULATOR_ENABLED: "true",
    WECHAT_PAY_ENABLED: "false",
    TEST_PAYMENTS_ENABLED: "true",
    BANK_TRANSFER_ENABLED: "true",
    WECHAT_SHIPPING_SIMULATOR_ENABLED: "true",
    WECHAT_SHIPPING_UPLOAD_ENABLED: "false",
    LOGISTICS_TRACKING_PROVIDER: "SIMULATOR",
    WAYBILL_PROVIDER: "SIMULATOR",
    ALLOWED_CATEGORIES,
    PICKUP_SECRET: bootstrap.pickupSecret,
    BOOTSTRAP_ADMIN_LOGIN: bootstrap.adminLogin,
    BOOTSTRAP_ADMIN_PASSWORD: bootstrap.adminPassword,
    WECHAT_PAY_ACCOUNTS_FILE: "",
    WECHAT_MCH_ID: "",
    WECHAT_MERCHANT_SERIAL: "",
    WECHAT_PRIVATE_KEY_FILE: "",
    WECHAT_API_V3_KEY: "",
    WX_MERCHANT_API_V3_KEY: "",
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
      stdio: ["ignore", logFd, logFd],
    },
  );

  const stop = async () => {
    if (proc.exitCode === null && proc.signalCode === null) {
      proc.kill("SIGTERM");
      for (let i = 0; i < 40; i += 1) {
        if (proc.exitCode !== null || proc.signalCode !== null) break;
        await new Promise((r) => setTimeout(r, 150));
      }
      if (proc.exitCode === null && proc.signalCode === null) {
        proc.kill("SIGKILL");
      }
    }
    try {
      fs.closeSync(logFd);
    } catch {
      // 忽略关闭异常
    }
    for (let i = 0; i < 30; i += 1) {
      if (!(await isPortOpen(host, port))) break;
      await new Promise((r) => setTimeout(r, 100));
    }
  };

  try {
    let ready = false;
    for (let i = 0; i < 160; i += 1) {
      if (proc.exitCode !== null || proc.signalCode !== null) {
        const tail = fs.existsSync(logPath)
          ? fs.readFileSync(logPath, "utf8").slice(-2000)
          : "";
        throw new Error(
          `LocalServer 启动提前退出 (code=${proc.exitCode}):\n${tail}`,
        );
      }
      try {
        const health = await httpJson(baseUrl, "GET", "/api/health");
        if (health.status === 200 && health.body?.status === "UP") {
          ready = true;
          break;
        }
      } catch {
        // 等待服务就绪
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!ready) {
      throw new Error(`等待 ${baseUrl}/api/health 就绪超时`);
    }
    return { baseUrl, stop };
  } catch (err) {
    await stop();
    throw err;
  }
}

/**
 * 启动本地演示宿主并准备确定性只读种子快照；返回 fixture 与 stop() 清理句柄。
 * - 默认优先克隆仓库内受控的 verification/visual/fixtures/seed-snapshot/ 到 <dataDir>/live-run/，
 *   保证任意全新克隆或 CI 环境首次运行 compare 即可 100% 确定性通过；
 * - 仅在显式指定 freshData=true 或仓库内尚无夹具快照时，才重新调用 tools/seed_demo.py 建库；
 * - 若跨自然日运行，自动对齐 live-run/local-database.json 中的时间戳并返回 dayShift 供前端图表归一化。
 */
async function startVisualDemoServer({
  port = 18084,
  host = "127.0.0.1",
  dataDir = path.join(ROOT, "runtime-data/phase0-visual-baseline"),
  fixtureSnapshotDir = DEFAULT_FIXTURE_SNAPSHOT_DIR,
  fixedTime = "2026-12-05T02:00:00.000Z",
  freshData = false,
  syncFixtureSnapshot = false,
  rebuild = false,
  externalBaseUrl = "",
  externalCredentialsPath = "",
} = {}) {
  if (externalBaseUrl) {
    if (!externalCredentialsPath || !fs.existsSync(externalCredentialsPath)) {
      throw new Error("使用 --base-url 时必须同时提供有效的 --credentials 路径");
    }
    const seedDoc = JSON.parse(fs.readFileSync(externalCredentialsPath, "utf8"));
    const fixture = await resolveContextFixture(externalBaseUrl, seedDoc);
    return {
      fixture: {
        ...fixture,
        dayShift: 0,
        dbShiftMs: 0,
        apiReverseShiftMs: 0,
        paidByDayShiftDays: 0,
      },
      async stop() {
        // 外部宿主由调用方自行管理
      },
    };
  }

  ensureBuiltArtifacts(rebuild);

  if (await isPortOpen(host, port)) {
    throw new Error(
      `专属端口 ${host}:${port} 已被占用，请先释放端口或通过 --port 指定空闲端口`,
    );
  }

  const seedSnapshotDir = path.join(dataDir, "seed-snapshot");
  const liveRunDir = path.join(dataDir, "live-run");
  const snapshotCredPath = path.join(seedSnapshotDir, "demo-accounts.json");
  const fixtureDbPath = path.join(fixtureSnapshotDir, "local-database.json");

  if (freshData && fs.existsSync(seedSnapshotDir)) {
    fs.rmSync(seedSnapshotDir, { recursive: true, force: true });
  }

  let sourceSnapshotDir = "";
  if (!freshData && fs.existsSync(fixtureDbPath)) {
    sourceSnapshotDir = fixtureSnapshotDir;
  } else if (!freshData && fs.existsSync(snapshotCredPath)) {
    sourceSnapshotDir = seedSnapshotDir;
  } else {
    const bootstrap = loadOrCreateBootstrap(seedSnapshotDir);
    const seedLogPath = path.join(seedSnapshotDir, "seed-server.log");
    const seedServer = await spawnLocalServerProcess({
      host,
      port,
      dataDir: seedSnapshotDir,
      bootstrap,
      logPath: seedLogPath,
    });
    try {
      const py = process.platform === "win32" ? "python" : "python3";
      const seedRes = spawnSync(
        py,
        [
          path.join(ROOT, "tools/seed_demo.py"),
          "--base-url",
          seedServer.baseUrl,
          "--admin-login",
          bootstrap.adminLogin,
          "--admin-password",
          bootstrap.adminPassword,
          "--credentials-out",
          snapshotCredPath,
          "--quiet",
        ],
        { cwd: ROOT, stdio: "inherit" },
      );
      if (seedRes.status !== 0) {
        throw new Error("执行 tools/seed_demo.py 灌入演示种子失败");
      }
      const seededDoc = JSON.parse(fs.readFileSync(snapshotCredPath, "utf8"));
      await ensureMerchantStaffRoleBinding(seedServer.baseUrl, seededDoc);
      fs.writeFileSync(
        path.join(seedSnapshotDir, "fixture-meta.json"),
        JSON.stringify(
          {
            schemaVersion: 1,
            fixtureDateShanghai: todayShanghaiDate(),
          },
          null,
          2,
        ) + "\n",
        "utf8",
      );
    } finally {
      await seedServer.stop();
    }
    if (syncFixtureSnapshot || !fs.existsSync(fixtureDbPath)) {
      syncSnapshotArtifacts(seedSnapshotDir, fixtureSnapshotDir);
    }
    sourceSnapshotDir = seedSnapshotDir;
  }

  // 每次运行从不可变快照克隆独立 live-run 目录，保证跨轮及全新克隆数据库状态 100% 一致
  syncSnapshotArtifacts(sourceSnapshotDir, liveRunDir);

  let fixtureDateShanghai = "2026-12-05";
  const metaPath = path.join(liveRunDir, "fixture-meta.json");
  if (fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      if (meta.fixtureDateShanghai) {
        fixtureDateShanghai = meta.fixtureDateShanghai;
      }
    } catch {
      // 回退默认夹具日期
    }
  }

  const bootstrap = loadOrCreateBootstrap(liveRunDir);
  const liveDbPath = path.join(liveRunDir, "local-database.json");
  const livePaySimPath = path.join(liveRunDir, "wechat-pay-simulator.json");
  const dbAnchorMs = detectDatabaseAnchorMs(liveDbPath, bootstrap.pickupSecret);
  let timePlan = computeTimeShiftPlan({
    dbAnchorMs,
    fixtureDateShanghai,
    nowMs: Date.now(),
    fixedTimeIso: fixedTime,
  });
  if (timePlan.waitBeforeShiftMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, timePlan.waitBeforeShiftMs));
    timePlan = computeTimeShiftPlan({
      dbAnchorMs,
      fixtureDateShanghai,
      nowMs: Date.now(),
      fixedTimeIso: fixedTime,
    });
  }
  if (timePlan.needsShift && timePlan.dbShiftMs !== 0) {
    const stats = shiftDatabaseTimestamps(
      liveDbPath,
      timePlan.dbShiftMs,
      bootstrap.pickupSecret,
    );
    shiftIsoTimestampsInFile(livePaySimPath, timePlan.dbShiftMs);
    console.log(
      `[visual-baseline] 跨日/时钟对齐：已平移 ${stats.encryptedShifted} 条 AES-256-GCM 密文聚合与 ${stats.plaintextShifted} 条明文聚合（dayShift=${timePlan.dayShift}, dbShiftMs=${timePlan.dbShiftMs}, apiReverseShiftMs=${timePlan.apiReverseShiftMs}, paidByDayShiftDays=${timePlan.paidByDayShiftDays}）`,
    );
  }

  const liveLogPath = path.join(liveRunDir, "visual-server.log");
  const liveServer = await spawnLocalServerProcess({
    host,
    port,
    dataDir: liveRunDir,
    bootstrap,
    logPath: liveLogPath,
  });

  try {
    const liveCredPath = path.join(sourceSnapshotDir, "demo-accounts.json");
    const seedDoc = fs.existsSync(liveCredPath)
      ? JSON.parse(fs.readFileSync(liveCredPath, "utf8"))
      : null;
    const fixture = await resolveContextFixture(
      liveServer.baseUrl,
      seedDoc,
      bootstrap,
    );
    return {
      fixture: {
        ...fixture,
        dayShift: timePlan.dayShift,
        fixtureDateShanghai,
        dbAnchorMs: timePlan.dbAnchorMs,
        dbAnchorDateShanghai: timePlan.dbAnchorDateShanghai,
        liveAnchorMs: timePlan.liveAnchorMs,
        liveAnchorDateShanghai: timePlan.liveAnchorDateShanghai,
        dbShiftMs: timePlan.dbShiftMs,
        apiReverseShiftMs: timePlan.apiReverseShiftMs,
        paidByDayShiftDays: timePlan.paidByDayShiftDays,
      },
      stop: liveServer.stop,
    };
  } catch (err) {
    await liveServer.stop();
    throw err;
  }
}

module.exports = {
  DEFAULT_FIXTURE_SNAPSHOT_DIR,
  ROOT,
  VISUAL_FIXTURE_BOOTSTRAP,
  computeTimeShiftPlan,
  daysBetweenIsoDates,
  decryptPiiEnvelope,
  derivePiiEnvelopeKey,
  detectDatabaseAnchorMs,
  encryptPiiEnvelope,
  isPiiEnvelope,
  loadPlaywright,
  normalizeApiResponseJson,
  resolveChromeExecutable,
  shiftDatabaseTimestamps,
  shiftIsoDateString,
  shiftIsoTimestampsInFile,
  shiftIsoTimestampsInString,
  shiftIsoTimestampsInValue,
  shiftIsoUtcString,
  startVisualDemoServer,
  toShanghaiDate,
};
