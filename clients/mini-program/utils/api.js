const config = require("../config");
const commands = require("../generated/commands");
const errors = require("./errors");
const SESSION = "market.session.v2";
const TAB_PAGES = [
  "/pages/home/index",
  "/pages/clearance/index",
  "/pages/wholesale/index",
  "/pages/cart/index",
  "/pages/orders/index",
];

/** @typedef {{token: string, userId: string}} Session */
/** @typedef {{v: number, userId: string, command: string, key: string, createdAt: number, quoteId?: string, quoteExpiresAt?: string, fromCart?: boolean, summary?: string}} TxHandle */
/** @typedef {Error & {code?: string, status?: number, ref?: string, loginRequired?: boolean, network?: boolean, txOutcome?: "COMMITTED"|"REJECTED"|"UNKNOWN"}} MiniApiError */

const TX_HANDLE_PREFIX = "market.txHandle.v2.";
let sessionEpoch = 1;
/** @type {Map<string, TxHandle>} */
const memoryTxHandles = new Map();
/** @type {Map<string, string>} */
const pendingCommandKeys = new Map();

function fnvHash(input) {
  let h = 0x811c9dc5;
  const text = String(input || "");
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

function sanitizeSegment(raw) {
  return String(raw || "")
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .slice(0, 100);
}

function txUserPrefix(userId) {
  return TX_HANDLE_PREFIX + fnvHash(userId) + ".";
}

function txHandleStorageKey(userId, key) {
  return txUserPrefix(userId) + sanitizeSegment(key);
}

function parseTxOutcome(payload) {
  if (!payload || typeof payload !== "object") return undefined;
  const raw = payload.txOutcome;
  if (raw === "COMMITTED" || raw === "REJECTED" || raw === "UNKNOWN") {
    return raw;
  }
  return undefined;
}

function classifyCommandOutcome(err) {
  return err && err.txOutcome === "REJECTED" ? "REJECTED" : "UNKNOWN";
}

function sanitizeTxHandle(input) {
  if (!input || typeof input !== "object") return null;
  const userId = String(input.userId || "").trim();
  const commandName = String(input.command || "").trim();
  const key = String(input.key || "").trim();
  if (!userId || !commandName || !key) return null;
  const clean = {
    v: 2,
    userId,
    command: commandName,
    key,
    createdAt:
      typeof input.createdAt === "number" && Number.isFinite(input.createdAt)
        ? input.createdAt
        : Date.now(),
  };
  if (typeof input.quoteId === "string" && input.quoteId.trim()) {
    clean.quoteId = input.quoteId.trim().slice(0, 100);
  }
  if (typeof input.quoteExpiresAt === "string" && input.quoteExpiresAt.trim()) {
    clean.quoteExpiresAt = input.quoteExpiresAt.trim().slice(0, 64);
  }
  if (typeof input.fromCart === "boolean") {
    clean.fromCart = input.fromCart;
  }
  if (typeof input.summary === "string" && input.summary.trim()) {
    clean.summary = input.summary.trim().slice(0, 48);
  }
  return clean;
}

function saveTxHandle(input) {
  const clean = sanitizeTxHandle(input);
  if (!clean) return null;
  const sKey = txHandleStorageKey(clean.userId, clean.key);
  try {
    wx.setStorageSync(sKey, clean);
    memoryTxHandles.delete(sKey);
    return clean;
  } catch (ignored) {
    memoryTxHandles.set(sKey, clean);
    return clean;
  }
}

function removeTxHandle(userId, key) {
  const cleanUser = String(userId || "").trim();
  const cleanKey = String(key || "").trim();
  if (!cleanUser || !cleanKey) return;
  const sKey = txHandleStorageKey(cleanUser, cleanKey);
  memoryTxHandles.delete(sKey);
  try {
    wx.removeStorageSync(sKey);
  } catch (ignored) {}
}

function listTxHandles(userId, commandName) {
  const cleanUser = String(userId || "").trim();
  if (!cleanUser) return [];
  const prefix = txUserPrefix(cleanUser);
  const found = new Map();
  let keys = null;
  try {
    if (typeof wx.getStorageInfoSync === "function") {
      const info = wx.getStorageInfoSync();
      if (info && Array.isArray(info.keys)) keys = info.keys;
    }
  } catch (ignored) {
    keys = null;
  }
  if (keys) {
    for (const k of keys) {
      if (typeof k !== "string" || !k.startsWith(prefix)) continue;
      try {
        const raw = wx.getStorageSync(k);
        const parsed = sanitizeTxHandle(raw);
        if (
          parsed &&
          parsed.userId === cleanUser &&
          (!commandName || parsed.command === commandName)
        ) {
          found.set(parsed.key, parsed);
        }
      } catch (ignored) {}
    }
  }
  for (const [k, handle] of memoryTxHandles.entries()) {
    if (!k.startsWith(prefix)) continue;
    if (found.has(handle.key)) continue;
    if (!commandName || handle.command === commandName) {
      found.set(handle.key, handle);
    }
  }
  return Array.from(found.values()).sort((a, b) => b.createdAt - a.createdAt);
}
function session() {
  return /** @type {Session} */ (wx.getStorageSync(SESSION)) || null;
}
function setSession(value) {
  sessionEpoch += 1;
  wx.setStorageSync(SESSION, value);
}
const orderMediaTempCache = new Map();

function clearSession() {
  const prev = session();
  sessionEpoch += 1;
  orderMediaTempCache.clear();
  // Decouple auth session lifecycle from unresolved zero-PII transaction handles:
  // NEVER delete market.txHandle.v2.* entries during logout or 401 refresh.
  // Purge only legacy PII-bearing market.pending.v2.* and contact drafts.
  if (prev && prev.userId) {
    for (const userKey of [
      "market.pending.v2." + prev.userId,
      "market.checkout.contact." + prev.userId,
    ]) {
      try {
        wx.removeStorageSync(userKey);
      } catch (ignored) {}
    }
  }
  wx.removeStorageSync(SESSION);
  for (const key of [
    "market.checkout.contact",
    "market.checkout.selections",
    "market.checkout.fromCart",
    "market.search.history",
  ]) {
    try {
      wx.removeStorageSync(key);
    } catch (ignored) {}
  }
}
function url(path) {
  return config.apiBase.replace(/\/$/, "") + path;
}
function isTabPage(targetUrl) {
  const clean = String(targetUrl || "").split("?")[0];
  return TAB_PAGES.includes(clean);
}
/* 微信小程序跳转到 tabBar 页面必须使用 wx.switchTab，不能调用 navigateTo / redirectTo。 */
function go(targetUrl, options = {}) {
  const clean = String(targetUrl || "").split("?")[0];
  if (isTabPage(clean)) {
    if (typeof wx.switchTab === "function") {
      return wx.switchTab({ url: clean });
    }
    return wx.navigateTo({ url: clean });
  }
  if (options.redirect && typeof wx.redirectTo === "function") {
    return wx.redirectTo({ url: targetUrl });
  }
  return wx.navigateTo({ url: targetUrl });
}
/**
 * @template [T=any]
 * @param {string} path
 * @param {WxMethod} [method]
 * @param {unknown} [data]
 * @param {Record<string, string>} [headers]
 * @param {{strictCommandEnvelope?: boolean}} [options]
 * @returns {Promise<T>}
 */
function request(path, method = "GET", data, headers = {}, options = {}) {
  return new Promise((resolve, reject) => {
    const s = session();
    const capturedToken = s && s.token ? s.token : "";
    const capturedEpoch = sessionEpoch;
    /** @type {Record<string, string>} */
    const header = Object.assign(
      { "content-type": "application/json" },
      headers,
    );
    if (s) header.Authorization = "Bearer " + s.token;
    wx.request({
      url: url(path),
      method,
      data,
      header,
      timeout: 20000,
      /** @param {{statusCode: number, data: { data?: T, code?: string, requestId?: string }}} r */
      success(r) {
        if (r.statusCode >= 200 && r.statusCode < 300) {
          if (options && options.strictCommandEnvelope) {
            const payload = r.data;
            const serverOutcome = parseTxOutcome(payload);
            const hasData =
              payload &&
              typeof payload === "object" &&
              Object.prototype.hasOwnProperty.call(payload, "data") &&
              payload.data !== undefined &&
              payload.data !== null;
            if (
              r.statusCode === 204 ||
              !hasData ||
              (serverOutcome !== undefined && serverOutcome !== "COMMITTED")
            ) {
              /** @type {MiniApiError} */
              const invalid = new Error("服务返回格式异常，请核对交易结果后再操作");
              invalid.code = "INVALID_RESPONSE";
              invalid.status = r.statusCode;
              invalid.txOutcome = "UNKNOWN";
              return reject(invalid);
            }
            return resolve(payload.data);
          }
          return resolve(r.data && r.data.data);
        }
        if (
          path === "/api/health" &&
          r.statusCode === 503 &&
          r.data &&
          r.data.data &&
          typeof r.data.data === "object"
        )
          return resolve(r.data.data);
        /** @type {MiniApiError} */
        const error = errors.fromResponse(r.statusCode, r.data);
        error.txOutcome = parseTxOutcome(r.data) || "UNKNOWN";
        if (r.statusCode === 401) {
          const current = session();
          if (
            capturedToken &&
            current &&
            current.token === capturedToken &&
            capturedEpoch === sessionEpoch
          ) {
            clearSession();
          }
        }
        reject(error);
      },
      fail(err) {
        const raw = String((err && err.errMsg) || "");
        const isDomainBlocked = /domain list|合法域名/i.test(raw);
        const msg = isDomainBlocked
          ? config.allowDevelopmentPassword
            ? "请求被微信域名校验拦截，请在开发者工具右上角「详情→本地设置」勾选「不校验合法域名」后重试"
            : "网络请求受限，请稍后重试"
          : "网络超时，请重试";
        /** @type {MiniApiError} */
        const e = new Error(msg);
        e.network = true;
        e.txOutcome = "UNKNOWN";
        reject(e);
      },
    });
  });
}
function uid() {
  return (
    Date.now().toString(36) +
    "-" +
    Math.random().toString(36).slice(2) +
    "-" +
    Math.random().toString(36).slice(2)
  );
}
function loginRequired() {
  /** @type {MiniApiError} */
  const e = new Error(errors.message("LOGIN_REQUIRED", 401));
  e.code = "LOGIN_REQUIRED";
  e.status = 401;
  e.ref = "";
  e.loginRequired = true;
  e.txOutcome = "UNKNOWN";
  return e;
}
function fingerprintHash(body) {
  if (body && typeof body === "object" && typeof body.base64 === "string") {
    const b64 = body.base64;
    const summary =
      "[b64:" + b64.length + ":" + b64.slice(0, 32) + ":" + b64.slice(-32) + "]";
    return fnvHash(JSON.stringify(Object.assign({}, body, { base64: summary })));
  }
  return fnvHash(JSON.stringify(body));
}
function command(name, body, scope = name, explicitKey) {
  if (!commands.ALL.includes(name)) {
    return Promise.reject(new Error("暂不支持此操作，请刷新重试"));
  }
  const s = session();
  if (!s) return Promise.reject(loginRequired());
  // Purge deprecated legacy PII blob if present from earlier client versions.
  try {
    if (wx.getStorageSync("market.pending.v2." + s.userId)) {
      wx.removeStorageSync("market.pending.v2." + s.userId);
    }
  } catch (ignored) {}
  const fpKey = s.userId + ":" + scope + ":" + name + ":" + fingerprintHash(body);
  const key =
    (typeof explicitKey === "string" && explicitKey.trim()) ||
    pendingCommandKeys.get(fpKey) ||
    uid();
  if (!explicitKey) {
    if (pendingCommandKeys.size > 160) {
      const oldest = pendingCommandKeys.keys().next().value;
      if (oldest) pendingCommandKeys.delete(oldest);
    }
    pendingCommandKeys.set(fpKey, key);
  }
  return request(
    "/api/commands/" + name,
    "POST",
    body,
    { "Idempotency-Key": key },
    { strictCommandEnvelope: true },
  )
    .then((result) => {
      if (!explicitKey && pendingCommandKeys.get(fpKey) === key) {
        pendingCommandKeys.delete(fpKey);
      }
      return result;
    })
    .catch((e) => {
      if (
        !explicitKey &&
        classifyCommandOutcome(e) === "REJECTED" &&
        pendingCommandKeys.get(fpKey) === key
      ) {
        pendingCommandKeys.delete(fpKey);
      }
      throw e;
    });
}
function queryCommandReceipt(commandName, key, quoteId) {
  const parts = [
    "command=" + encodeURIComponent(commandName),
    "key=" + encodeURIComponent(key),
  ];
  if (quoteId) {
    parts.push("quoteId=" + encodeURIComponent(quoteId));
  }
  return request("/api/command-receipts?" + parts.join("&"), "GET");
}
function requireLogin() {
  if (session()) return true;
  go("/pages/login/index");
  return false;
}
async function all(view, extra = {}) {
  let cursor = "";
  const items = [];
  for (let n = 0; n < 20; n++) {
    const query = Object.assign(
      { view, scope: "buyer" },
      extra,
      cursor ? { cursor } : {},
    );
    const qs = Object.keys(query)
      .map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(query[k]))
      .join("&");
    /** @type {{items?: any[], nextCursor?: string} | null} */
    const page = await request("/api/query?" + qs);
    const list = page && Array.isArray(page.items) ? page.items : [];
    items.push(...list);
    if (!page || !page.nextCursor) return items;
    cursor = page.nextCursor;
  }
  throw new Error("记录较多，仅展示近期记录");
}
/**
 * @param {string} purpose
 * @returns {Promise<{id: string, tempFilePath: string}>}
 */
async function upload(purpose) {
  const chosen = await new Promise((resolve, reject) =>
    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sizeType: ["compressed"],
      success: resolve,
      fail: reject,
    }),
  );
  const file = chosen.tempFiles[0];
  if (file.size > 2 * 1024 * 1024)
    throw new Error("单张图片不能超过 2MB，请压缩后上传");
  const bytes = wx.getFileSystemManager().readFileSync(file.tempFilePath);
  const data = new Uint8Array(bytes);
  let mediaType;
  if (data[0] === 0x89 && data[1] === 0x50) mediaType = "image/png";
  else if (data[0] === 0xff && data[1] === 0xd8) mediaType = "image/jpeg";
  else throw new Error("仅支持上传 JPG 或 PNG 格式图片");
  /** @type {{id: string}} */
  const uploaded = await command(
    "evidence.upload",
    { mediaType, base64: wx.arrayBufferToBase64(bytes), purpose },
    "upload." + uid(),
  );
  return Object.assign({}, uploaded, { tempFilePath: file.tempFilePath || "" });
}
function cachedOrderMedia(orderId, evidenceId) {
  if (!orderId || !evidenceId) return "";
  return orderMediaTempCache.get(orderId + ":" + evidenceId) || "";
}
async function downloadOrderMedia(orderId, evidenceId) {
  if (!orderId || !evidenceId) return "";
  const cacheKey = orderId + ":" + evidenceId;
  const hit = orderMediaTempCache.get(cacheKey);
  if (hit) return hit;
  const s = session();
  if (!s || !s.token || typeof wx === "undefined" || typeof wx.downloadFile !== "function") {
    return "";
  }
  const downloaded = await new Promise((resolve, reject) =>
    wx.downloadFile({
      url: url(
        "/api/order-media/" +
          encodeURIComponent(orderId) +
          "/" +
          encodeURIComponent(evidenceId),
      ),
      header: { Authorization: "Bearer " + s.token },
      success: resolve,
      fail: reject,
    }),
  );
  if (!downloaded || downloaded.statusCode !== 200 || !downloaded.tempFilePath) {
    return "";
  }
  if (orderMediaTempCache.size >= 120) {
    const oldest = orderMediaTempCache.keys().next().value;
    if (oldest) orderMediaTempCache.delete(oldest);
  }
  orderMediaTempCache.set(cacheKey, downloaded.tempFilePath);
  return downloaded.tempFilePath;
}
function shipmentTracking(shipmentId) {
  return request("/api/shipments/" + encodeURIComponent(shipmentId) + "/tracking");
}
async function openEvidencePdf(evidenceId) {
  const s = session();
  if (!s) throw loginRequired();
  const downloaded = await new Promise((resolve, reject) =>
    wx.downloadFile({
      url: url("/api/evidence/" + encodeURIComponent(evidenceId)),
      header: { Authorization: "Bearer " + s.token },
      success: resolve,
      fail: reject,
    }),
  );
  if (downloaded.statusCode !== 200) {
    throw new Error("电子发票文件下载失败，请稍后重试");
  }
  await new Promise((resolve, reject) =>
    wx.openDocument({
      filePath: downloaded.tempFilePath,
      fileType: "pdf",
      showMenu: true,
      success: resolve,
      fail: reject,
    }),
  );
  return downloaded.tempFilePath;
}
module.exports = {
  TAB_PAGES,
  isTabPage,
  go,
  request,
  command,
  queryCommandReceipt,
  classifyCommandOutcome,
  saveTxHandle,
  removeTxHandle,
  listTxHandles,
  uid,
  session,
  setSession,
  clearSession,
  requireLogin,
  loginRequired,
  all,
  upload,
  url,
  cachedOrderMedia,
  downloadOrderMedia,
  shipmentTracking,
  openEvidencePdf,
};
