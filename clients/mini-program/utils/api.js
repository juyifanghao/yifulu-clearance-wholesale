const config = require("../config");
const commands = require("../generated/commands");
const errors = require("./errors");
const { clearOrderPlaceHandle } = require("./txRecovery");
const routes = require("./routes");
const SESSION = "market.session.v2";
const TAB_PAGES = routes.TAB_PAGES;

/** @typedef {{token: string, userId: string}} Session */
/** @typedef {Error & {code?: string, status?: number, ref?: string, loginRequired?: boolean, network?: boolean, txOutcome?: "COMMITTED"|"REJECTED"|"UNKNOWN"}} MiniApiError */

let sessionEpoch = 1;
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

/**
 * @param {any} payload
 * @returns {"COMMITTED"|"REJECTED"|"UNKNOWN"|undefined}
 */
function parseTxOutcome(payload) {
  if (!payload || typeof payload !== "object") return undefined;
  const raw = payload.txOutcome;
  if (raw === "COMMITTED" || raw === "REJECTED" || raw === "UNKNOWN") {
    return raw;
  }
  return undefined;
}

/**
 * @param {any} err
 * @returns {"REJECTED"|"UNKNOWN"}
 */
function classifyCommandOutcome(err) {
  return err && err.txOutcome === "REJECTED" ? "REJECTED" : "UNKNOWN";
}

function session() {
  return /** @type {Session} */ (wx.getStorageSync(SESSION)) || null;
}
/** @type {Record<string, number>} */
const PUBLIC_GET_TTL_MS = {
  "/api/health": 60 * 1000,
  "/api/categories": 120 * 1000,
  "/api/portal/home": 30 * 1000,
};
const DEDUPE_GET_PATHS = new Set(Object.keys(PUBLIC_GET_TTL_MS));
/** @type {Map<string, Promise<any>>} */
const inflightPublicGets = new Map();
/** @type {Map<string, {value: any, expiresAt: number}>} */
const publicGetCache = new Map();
/** @type {Map<string, number>} */
const publicGetVersion = new Map();

function setSession(value) {
  sessionEpoch += 1;
  inflightPublicGets.clear();
  publicGetCache.clear();
  publicGetVersion.clear();
  wx.setStorageSync(SESSION, value);
}
const orderMediaTempCache = new Map();
/** @type {Map<string, Promise<string>>} */
const orderMediaInflight = new Map();

function clearSession() {
  const prev = session();
  sessionEpoch += 1;
  inflightPublicGets.clear();
  publicGetCache.clear();
  publicGetVersion.clear();
  pendingCommandKeys.clear();
  orderMediaTempCache.clear();
  orderMediaInflight.clear();
  if (prev && prev.userId) {
    clearOrderPlaceHandle(prev.userId);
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
    "market.search.history.guest",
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
  const normalized = routes.normalizeRoute(targetUrl);
  const clean = normalized.split("?")[0];
  return TAB_PAGES.includes(clean);
}
/* 微信小程序跳转到 tabBar 页面必须使用 wx.switchTab，不能调用 navigateTo / redirectTo；携带 query 时通过 tabIntent 总线透传。 */
function go(targetUrl, options = {}) {
  const normalized = routes.normalizeRoute(targetUrl);
  const qIndex = normalized.indexOf("?");
  const clean = qIndex >= 0 ? normalized.slice(0, qIndex) : normalized;
  const queryStr = qIndex >= 0 ? normalized.slice(qIndex + 1) : "";
  if (TAB_PAGES.includes(clean)) {
    if (queryStr) {
      routes.setTabIntent(clean, routes.parseQueryString(queryStr));
    }
    if (typeof wx.switchTab === "function") {
      return wx.switchTab({ url: clean });
    }
    return wx.navigateTo({ url: clean });
  }
  if (options.redirect && typeof wx.redirectTo === "function") {
    return wx.redirectTo({ url: normalized });
  }
  return wx.navigateTo({ url: normalized });
}

function maybeClearSessionOn401(capturedToken, capturedEpoch) {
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

function buildNetworkError(err) {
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
  return e;
}

const PLACEHOLDER_API_DOMAIN = "REPLACE_WITH_YOUR_API_DOMAIN";
const API_BASE_UNCONFIGURED_MESSAGE =
  "小程序尚未配置正式后端 HTTPS 域名（config.js 仍为占位符），请先配置合法域名后再使用";

function isApiBaseUnconfigured() {
  const raw =
    config && typeof config.apiBase === "string" ? config.apiBase.trim() : "";
  return !raw || raw.includes(PLACEHOLDER_API_DOMAIN);
}

/**
 * @returns {MiniApiError}
 */
function buildApiBaseUnconfiguredError() {
  /** @type {MiniApiError} */
  const e = new Error(API_BASE_UNCONFIGURED_MESSAGE);
  e.code = "API_BASE_UNCONFIGURED";
  e.network = true;
  e.txOutcome = "REJECTED";
  return e;
}

/**
 * @template [T=any]
 * @param {string} path
 * @param {WxMethod} [method]
 * @param {unknown} [data]
 * @param {Record<string, string>} [headers]
 * @param {{strictCommandEnvelope?: boolean, forceRefresh?: boolean}} [options]
 * @returns {Promise<T>}
 */
function request(path, method = "GET", data, headers = {}, options = {}) {
  if (isApiBaseUnconfigured()) {
    return Promise.reject(buildApiBaseUnconfiguredError());
  }
  const forceRefresh = Boolean(options && options.forceRefresh === true);
  const canDedupe =
    method === "GET" &&
    data === undefined &&
    DEDUPE_GET_PATHS.has(path) &&
    (!headers || Object.keys(headers).length === 0) &&
    (!options || !options.strictCommandEnvelope);
  const ttlMs = canDedupe ? PUBLIC_GET_TTL_MS[path] || 0 : 0;
  const reqEpoch = sessionEpoch;
  const dedupeKey = canDedupe ? reqEpoch + ":" + path : "";
  let reqVersion = 0;
  if (dedupeKey) {
    if (forceRefresh) {
      reqVersion = (publicGetVersion.get(dedupeKey) || 0) + 1;
      publicGetVersion.set(dedupeKey, reqVersion);
      publicGetCache.delete(dedupeKey);
      inflightPublicGets.delete(dedupeKey);
    } else {
      if (ttlMs > 0) {
        const cached = publicGetCache.get(dedupeKey);
        if (cached && cached.expiresAt > Date.now()) {
          return Promise.resolve(cached.value);
        }
        if (cached) publicGetCache.delete(dedupeKey);
      }
      const existing = inflightPublicGets.get(dedupeKey);
      if (existing) return existing;
      reqVersion = publicGetVersion.get(dedupeKey) || 0;
    }
  }
  let lastStatusCode = 0;
  const promise = new Promise((resolve, reject) => {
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
        lastStatusCode = r.statusCode;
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
        if (r.statusCode === 401 && error.loginRequired) {
          maybeClearSessionOn401(capturedToken, capturedEpoch);
        }
        reject(error);
      },
      fail(err) {
        reject(buildNetworkError(err));
      },
    });
  });
  if (dedupeKey) {
    inflightPublicGets.set(dedupeKey, promise);
    promise.then(
      (value) => {
        if (
          ttlMs > 0 &&
          lastStatusCode >= 200 &&
          lastStatusCode < 300 &&
          reqEpoch === sessionEpoch &&
          reqVersion === (publicGetVersion.get(dedupeKey) || 0)
        ) {
          publicGetCache.set(dedupeKey, {
            value,
            expiresAt: Date.now() + ttlMs,
          });
        }
        if (inflightPublicGets.get(dedupeKey) === promise) {
          inflightPublicGets.delete(dedupeKey);
        }
      },
      () => {
        if (inflightPublicGets.get(dedupeKey) === promise) {
          inflightPublicGets.delete(dedupeKey);
        }
      },
    );
  }
  return promise;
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
/**
 * @param {string} [customMessage]
 * @returns {MiniApiError}
 */
function loginRequired(customMessage) {
  /** @type {MiniApiError} */
  const e = new Error(customMessage || errors.message("LOGIN_REQUIRED", 401));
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
function requireLogin(redirectUrl) {
  if (session()) return true;
  let target = redirectUrl || "";
  if (!target && typeof getCurrentPages === "function") {
    try {
      const pages = getCurrentPages();
      const top = pages && pages.length ? pages[pages.length - 1] : null;
      if (top && top.route) {
        const opts = top.options || {};
        const qs = Object.keys(opts)
          .filter((k) => opts[k] !== undefined && opts[k] !== null && opts[k] !== "")
          .map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(String(opts[k])))
          .join("&");
        target = "/" + top.route + (qs ? "?" + qs : "");
      }
    } catch (ignored) {}
  }
  const loginUrl = target
    ? routes.ROUTES.LOGIN + "?redirect=" + encodeURIComponent(target)
    : routes.ROUTES.LOGIN;
  go(loginUrl);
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
const MAX_UPLOAD_IMAGE_BYTES = 2 * 1024 * 1024;

function compressImageToTempFile(src, quality) {
  return new Promise((resolve, reject) =>
    wx.compressImage({
      src,
      quality,
      success: (res) =>
        res && res.tempFilePath
          ? resolve(res.tempFilePath)
          : reject(new Error("图片压缩失败")),
      fail: reject,
    }),
  );
}

function resolveLocalFileSize(fs, filePath) {
  if (fs && typeof fs.getFileInfo === "function") {
    return new Promise((resolve) => {
      fs.getFileInfo({
        filePath,
        success: (info) =>
          resolve(info && typeof info.size === "number" ? info.size : -1),
        fail: () => resolve(-1),
      });
    });
  }
  return Promise.resolve(-1);
}

/**
 * 选择单张本地图片并在超过 2MB 时自动压缩（75% / 50% 两档）及完成 JPG/PNG/WebP 文件头前置校验（不触发任何后端写入命令）。
 * 优先走 wx.uploadFile 直传 multipart，仅在无 wx.uploadFile 能力时按需编码 base64。
 * @returns {Promise<{mediaType: string, base64: string, tempFilePath: string}>}
 */
async function pickImage() {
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
  const fs = wx.getFileSystemManager();
  let targetPath = file.tempFilePath;
  let targetSize = Number(file.size || 0);
  if (
    targetSize > MAX_UPLOAD_IMAGE_BYTES &&
    typeof wx.compressImage === "function"
  ) {
    for (const quality of [75, 50]) {
      try {
        const compressedPath = await compressImageToTempFile(
          file.tempFilePath,
          quality,
        );
        let nextSize = await resolveLocalFileSize(fs, compressedPath);
        if (nextSize < 0 && fs && typeof fs.readFileSync === "function") {
          const probe = fs.readFileSync(compressedPath);
          nextSize =
            probe && typeof probe.byteLength === "number"
              ? probe.byteLength
              : -1;
        }
        targetPath = compressedPath;
        if (nextSize >= 0) {
          targetSize = nextSize;
        }
        if (nextSize > 0 && nextSize <= MAX_UPLOAD_IMAGE_BYTES) {
          break;
        }
      } catch (ignored) {
        // 压缩失败或仍超限时继续降档尝试，最终由大小校验拦截
      }
    }
  }
  if (targetSize > MAX_UPLOAD_IMAGE_BYTES)
    throw new Error("单张图片不能超过 2MB，请压缩后上传");
  const bytes = fs.readFileSync(targetPath);
  if (
    bytes &&
    typeof bytes.byteLength === "number" &&
    bytes.byteLength > MAX_UPLOAD_IMAGE_BYTES
  ) {
    throw new Error("单张图片不能超过 2MB，请压缩后上传");
  }
  const data = new Uint8Array(bytes);
  let mediaType;
  if (data[0] === 0x89 && data[1] === 0x50) mediaType = "image/png";
  else if (data[0] === 0xff && data[1] === 0xd8) mediaType = "image/jpeg";
  else if (
    data.length >= 16 &&
    data[0] === 0x52 &&
    data[1] === 0x49 &&
    data[2] === 0x46 &&
    data[3] === 0x46 &&
    data[8] === 0x57 &&
    data[9] === 0x45 &&
    data[10] === 0x42 &&
    data[11] === 0x50 &&
    data[12] === 0x56 &&
    data[13] === 0x50 &&
    data[14] === 0x38 &&
    (data[15] === 0x20 || data[15] === 0x4c || data[15] === 0x58)
  )
    mediaType = "image/webp";
  else throw new Error("仅支持上传 JPG、PNG 或 WebP 格式图片");
  const needsBase64 = typeof wx.uploadFile !== "function";
  return {
    mediaType,
    base64: needsBase64 ? wx.arrayBufferToBase64(bytes) : "",
    tempFilePath: targetPath || "",
  };
}
/**
 * 通过 wx.uploadFile 以 multipart/form-data 直传 POST /api/evidence/upload（零 Base64 膨胀）。
 * @param {string} filePath
 * @param {string} purpose
 * @returns {Promise<{id: string, publicUrl?: string | null}>}
 */
function uploadMultipart(filePath, purpose) {
  if (isApiBaseUnconfigured()) {
    return Promise.reject(buildApiBaseUnconfiguredError());
  }
  const s = session();
  if (!s) return Promise.reject(loginRequired());
  const capturedToken = s.token || "";
  const capturedEpoch = sessionEpoch;
  const idemKey = uid();
  return new Promise((resolve, reject) => {
    wx.uploadFile({
      url: url("/api/evidence/upload"),
      filePath,
      name: "file",
      formData: { purpose },
      header: {
        Authorization: "Bearer " + s.token,
        "Idempotency-Key": idemKey,
      },
      timeout: 20000,
      success(r) {
        let payload = null;
        if (typeof r.data === "string") {
          try {
            payload = JSON.parse(r.data);
          } catch (ignored) {
            payload = null;
          }
        } else if (r.data && typeof r.data === "object") {
          payload = r.data;
        }
        if (r.statusCode >= 200 && r.statusCode < 300) {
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
            const invalid = new Error("图片上传响应异常，请稍后重试");
            invalid.code = "INVALID_RESPONSE";
            invalid.status = r.statusCode;
            invalid.txOutcome = "UNKNOWN";
            return reject(invalid);
          }
          return resolve(payload.data);
        }
        /** @type {MiniApiError} */
        const error = errors.fromResponse(r.statusCode, payload);
        error.txOutcome = parseTxOutcome(payload) || "UNKNOWN";
        if (r.statusCode === 401 && error.loginRequired) {
          maybeClearSessionOn401(capturedToken, capturedEpoch);
        }
        reject(error);
      },
      fail(err) {
        reject(buildNetworkError(err));
      },
    });
  });
}
/**
 * @param {string} purpose
 * @param {{mediaType: string, base64?: string, tempFilePath?: string}} [prepared]
 * @returns {Promise<{id: string, publicUrl: string | null, tempFilePath: string}>}
 */
async function upload(purpose, prepared) {
  const picked = prepared || (await pickImage());
  /** @type {{id: string, publicUrl?: string | null}} */
  let uploaded;
  if (picked.tempFilePath && typeof wx.uploadFile === "function") {
    uploaded = await uploadMultipart(picked.tempFilePath, purpose);
  } else {
    let base64 = picked.base64 || "";
    if (!base64 && picked.tempFilePath && typeof wx.getFileSystemManager === "function") {
      const bytes = wx.getFileSystemManager().readFileSync(picked.tempFilePath);
      base64 = wx.arrayBufferToBase64(bytes);
    }
    uploaded = await command(
      "evidence.upload",
      { mediaType: picked.mediaType, base64, purpose },
      "upload." + uid(),
    );
  }
  return Object.assign({}, uploaded, {
    publicUrl: (uploaded && uploaded.publicUrl) || null,
    tempFilePath: picked.tempFilePath || "",
  });
}
function cachedOrderMedia(orderId, evidenceId) {
  if (!orderId || !evidenceId) return "";
  return orderMediaTempCache.get(orderId + ":" + evidenceId) || "";
}
/**
 * Authenticated `wx.downloadFile` wrapper that consistently clears stale local sessions on HTTP 401.
 * @param {string} path
 * @param {{failureMessage?: string}} [options]
 * @returns {Promise<{statusCode: number, tempFilePath: string}>}
 */
async function downloadAuthenticatedFile(path, options = {}) {
  if (isApiBaseUnconfigured()) {
    throw buildApiBaseUnconfiguredError();
  }
  const s = session();
  if (!s || !s.token) {
    throw loginRequired();
  }
  if (typeof wx === "undefined" || typeof wx.downloadFile !== "function") {
    throw new Error(options.failureMessage || "文件下载失败，请稍后重试");
  }
  const capturedToken = s.token;
  const capturedEpoch = sessionEpoch;
  let downloaded;
  try {
    downloaded = await new Promise((resolve, reject) =>
      wx.downloadFile({
        url: url(path),
        header: { Authorization: "Bearer " + capturedToken },
        success: resolve,
        fail: reject,
      }),
    );
  } catch (err) {
    throw buildNetworkError(err);
  }
  if (downloaded && downloaded.statusCode === 401) {
    maybeClearSessionOn401(capturedToken, capturedEpoch);
    throw loginRequired("登录已失效，请重新登录");
  }
  if (!downloaded || downloaded.statusCode !== 200 || !downloaded.tempFilePath) {
    throw new Error(options.failureMessage || "文件下载失败，请稍后重试");
  }
  return {
    statusCode: downloaded.statusCode,
    tempFilePath: downloaded.tempFilePath,
  };
}
async function downloadOrderMedia(orderId, evidenceId) {
  if (!orderId || !evidenceId) return "";
  const cacheKey = orderId + ":" + evidenceId;
  const hit = orderMediaTempCache.get(cacheKey);
  if (hit) return hit;
  const pending = orderMediaInflight.get(cacheKey);
  if (pending) return pending;
  const s = session();
  if (!s || !s.token || typeof wx === "undefined" || typeof wx.downloadFile !== "function") {
    return "";
  }
  const reqEpoch = sessionEpoch;
  const task = downloadAuthenticatedFile(
    "/api/order-media/" +
      encodeURIComponent(orderId) +
      "/" +
      encodeURIComponent(evidenceId),
    { failureMessage: "图片加载失败，请重试" },
  )
    .then((downloaded) => {
      if (reqEpoch !== sessionEpoch) {
        return "";
      }
      if (orderMediaTempCache.size >= 120) {
        const oldest = orderMediaTempCache.keys().next().value;
        if (oldest) orderMediaTempCache.delete(oldest);
      }
      orderMediaTempCache.set(cacheKey, downloaded.tempFilePath);
      return downloaded.tempFilePath;
    })
    .catch(() => "")
    .finally(() => {
      if (orderMediaInflight.get(cacheKey) === task) {
        orderMediaInflight.delete(cacheKey);
      }
    });
  orderMediaInflight.set(cacheKey, task);
  return task;
}
function shipmentTracking(shipmentId) {
  return request("/api/shipments/" + encodeURIComponent(shipmentId) + "/tracking");
}
function orderDocument(orderId) {
  return apiExports.request(
    "/api/orders/" + encodeURIComponent(orderId) + "/document",
    "GET",
  );
}
async function openEvidencePdf(evidenceId) {
  const downloaded = await downloadAuthenticatedFile(
    "/api/evidence/" + encodeURIComponent(evidenceId),
    { failureMessage: "电子发票文件下载失败，请稍后重试" },
  );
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
/**
 * @param {{forceRefresh?: boolean}} [options]
 * @returns {Promise<any>}
 */
function portalHome(options) {
  return request("/api/portal/home", "GET", undefined, {}, options);
}
function approvalSheet(payload) {
  return request("/api/buyer/approval-sheet", "POST", payload);
}
function checkoutContext(payload) {
  return request("/api/buyer/checkout-context", "POST", payload || {});
}
function buyerDashboard(window = "all") {
  return request(
    "/api/dashboard?scope=buyer&window=" + encodeURIComponent(window),
  );
}
function listAddresses() {
  return request("/api/buyer/addresses");
}
function saveAddress(payload) {
  return command("buyer.addressSave", payload);
}
function deleteAddress(addressId) {
  return command("buyer.addressDelete", { addressId });
}
function listFavorites() {
  return request("/api/buyer/favorites");
}
function toggleFavorite(listingId) {
  return command("buyer.favoriteToggle", { listingId });
}
function clearStaleFavorites() {
  return command("buyer.favoriteClearStale", {});
}
function frequentItems() {
  return request("/api/frequent-items");
}
function queryPage(path, cursor, limit) {
  const sep = String(path).includes("?") ? "&" : "?";
  const parts = [];
  if (cursor !== undefined && cursor !== null && cursor !== "") {
    parts.push("cursor=" + encodeURIComponent(String(cursor)));
  }
  if (limit !== undefined && limit !== null && limit !== "") {
    parts.push("limit=" + encodeURIComponent(String(limit)));
  }
  const urlPath = parts.length ? path + sep + parts.join("&") : path;
  return request(urlPath);
}
const apiExports = {
  TAB_PAGES,
  isTabPage,
  go,
  request,
  command,
  classifyCommandOutcome,
  uid,
  session,
  setSession,
  clearSession,
  requireLogin,
  loginRequired,
  all,
  pickImage,
  uploadMultipart,
  upload,
  url,
  cachedOrderMedia,
  downloadAuthenticatedFile,
  downloadOrderMedia,
  shipmentTracking,
  orderDocument,
  openEvidencePdf,
  portalHome,
  approvalSheet,
  checkoutContext,
  buyerDashboard,
  listAddresses,
  saveAddress,
  deleteAddress,
  listFavorites,
  toggleFavorite,
  clearStaleFavorites,
  frequentItems,
  queryPage,
};
module.exports = apiExports;
