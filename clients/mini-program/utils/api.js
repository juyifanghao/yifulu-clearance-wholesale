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

let sessionEpoch = 0;

function session() {
  return wx.getStorageSync(SESSION) || null;
}
function setSession(value) {
  sessionEpoch += 1;
  wx.setStorageSync(SESSION, value);
}
const orderMediaTempCache = new Map();

function clearSession() {
  sessionEpoch += 1;
  const prev = session();
  orderMediaTempCache.clear();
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
function isSessionCurrent(reqEpoch, reqToken) {
  if (!reqToken) return true;
  const latest = session();
  const latestToken = latest && latest.token ? String(latest.token) : "";
  return reqEpoch === sessionEpoch && latestToken === reqToken;
}
function staleSessionError(status) {
  const e = new Error(errors.message("STALE_SESSION", status || 401));
  e.code = "STALE_SESSION";
  e.status = status;
  e.staleSession = true;
  e.outcomeUnknown = false;
  return e;
}
function isStaleSessionError(e) {
  return Boolean(
    e &&
      typeof e === "object" &&
      (e.staleSession === true || e.code === "STALE_SESSION"),
  );
}
function malformedResponseError(status) {
  const e = new Error(errors.message("MALFORMED_RESPONSE", status || 200));
  e.code = "MALFORMED_RESPONSE";
  e.status = status;
  e.outcomeUnknown = true;
  e.hasStructuredCode = false;
  return e;
}
function request(path, method = "GET", data, headers = {}) {
  return new Promise((resolve, reject) => {
    const s = session();
    const reqEpoch = sessionEpoch;
    const reqToken = s && s.token ? String(s.token) : "";
    const header = Object.assign(
      { "content-type": "application/json" },
      headers,
    );
    if (reqToken) header.Authorization = "Bearer " + reqToken;
    wx.request({
      url: url(path),
      method,
      data,
      header,
      timeout: 20000,
      success(r) {
        if (reqToken && !isSessionCurrent(reqEpoch, reqToken)) {
          return reject(staleSessionError(r && r.statusCode));
        }
        if (r.statusCode >= 200 && r.statusCode < 300) {
          if (r.statusCode === 204) return resolve(undefined);
          if (
            !r.data ||
            typeof r.data !== "object" ||
            Array.isArray(r.data) ||
            r.data.ok === false ||
            !Object.prototype.hasOwnProperty.call(r.data, "data") ||
            r.data.data === undefined
          ) {
            return reject(malformedResponseError(r.statusCode));
          }
          return resolve(r.data.data);
        }
        if (
          path === "/api/health" &&
          r.statusCode === 503 &&
          r.data &&
          r.data.data &&
          typeof r.data.data === "object"
        )
          return resolve(r.data.data);
        const hasStructuredCode = Boolean(
          r.data &&
            typeof r.data === "object" &&
            !Array.isArray(r.data) &&
            typeof r.data.code === "string" &&
            r.data.code.trim().length > 0,
        );
        const error = errors.fromResponse(r.statusCode, r.data);
        error.hasStructuredCode = hasStructuredCode;
        error.outcomeUnknown =
          classifyCommandError(error).outcome === "UNKNOWN";
        if (r.statusCode === 401 && reqToken) {
          if (isSessionCurrent(reqEpoch, reqToken)) {
            clearSession();
          }
        }
        reject(error);
      },
      fail(err) {
        if (reqToken && !isSessionCurrent(reqEpoch, reqToken)) {
          return reject(staleSessionError());
        }
        const raw = String((err && err.errMsg) || "");
        const isDomainBlocked = /domain list|合法域名/i.test(raw);
        const msg = isDomainBlocked
          ? config.allowDevelopmentPassword
            ? "请求被微信域名校验拦截，请在开发者工具右上角「详情→本地设置」勾选「不校验合法域名」后重试"
            : "网络请求受限，请稍后重试"
          : "网络超时，请重试";
        const e = new Error(msg);
        e.network = true;
        e.outcomeUnknown = true;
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
  const e = new Error(errors.message("LOGIN_REQUIRED", 401));
  e.code = "LOGIN_REQUIRED";
  e.status = 401;
  e.ref = "";
  e.loginRequired = true;
  return e;
}
const PENDING_TTL_MS = 30 * 60 * 1000;
const HIGH_STAKES_PENDING_TTL_MS = 8 * 60 * 60 * 1000;
const HIGH_STAKES_COMMANDS = new Set([
  "order.place",
  "payment.create",
  "payment.voucher",
  "refund.request",
  "aftersales.open",
  "invoice.request",
  "shipment.receive",
]);
const RECEIPT_ID_REQUIRED_COMMANDS = new Set([
  "order.place",
  "payment.create",
  "refund.request",
  "aftersales.open",
  "invoice.request",
]);
const DEFINITE_NON_COMMIT_409_CODES = new Set([
  "OUT_OF_STOCK",
  "CHECKOUT_CHANGED_REPREVIEW",
  "CONTENT_VERSION_CONFLICT",
  "ACCOUNT_HAS_ACTIVE_OBLIGATIONS",
  "LAST_ADMIN_CANNOT_BE_REMOVED",
  "MERCHANT_OR_SUPPLIER_ACCOUNT_CANNOT_SELF_DELETE",
]);
function pendingTtlFor(name) {
  return HIGH_STAKES_COMMANDS.has(name)
    ? HIGH_STAKES_PENDING_TTL_MS
    : PENDING_TTL_MS;
}
function classifyCommandError(e, options = {}) {
  if (isStaleSessionError(e)) {
    return { outcome: "STALE_SESSION", shouldReleaseKey: false };
  }
  if (!e || typeof e !== "object") {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  if (e.network || e.outcomeUnknown === true || e.code === "MALFORMED_RESPONSE") {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  const status = e.status;
  if (typeof status !== "number") {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  if (status === 401 || status === 408 || status === 429 || status >= 500) {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  const code = typeof e.code === "string" ? e.code.trim() : "";
  if (e.hasStructuredCode !== true || !code) {
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  if (status === 409) {
    if (DEFINITE_NON_COMMIT_409_CODES.has(code)) {
      return { outcome: "DEFINITE_NON_COMMIT", shouldReleaseKey: true };
    }
    return { outcome: "UNKNOWN", shouldReleaseKey: false };
  }
  if (status === 403) {
    if (options.isRecoveryReplay) {
      return { outcome: "UNKNOWN", shouldReleaseKey: false };
    }
    return { outcome: "DEFINITE_NON_COMMIT", shouldReleaseKey: true };
  }
  if (status === 400 || status === 404 || status === 422) {
    return { outcome: "DEFINITE_NON_COMMIT", shouldReleaseKey: true };
  }
  return { outcome: "UNKNOWN", shouldReleaseKey: false };
}
function fingerprintPayload(body) {
  if (body && typeof body === "object" && typeof body.base64 === "string") {
    const b64 = body.base64;
    const summary =
      "[b64:" +
      b64.length +
      ":" +
      b64.slice(0, 32) +
      ":" +
      b64.slice(-32) +
      "]";
    return JSON.stringify(Object.assign({}, body, { base64: summary }));
  }
  return JSON.stringify(body);
}
function safeSavePending(storage, list) {
  try {
    wx.setStorageSync(storage, list);
  } catch (ignored) {
    try {
      wx.setStorageSync(storage, list.slice(-20));
    } catch (ignored2) {}
  }
}
function command(name, body, scope = name, options = {}) {
  if (!commands.ALL.includes(name)) {
    return Promise.reject(new Error("暂不支持此操作，请刷新重试"));
  }
  const s = session();
  if (!s) return Promise.reject(loginRequired());
  const reqEpoch = sessionEpoch;
  const reqToken = s.token ? String(s.token) : "";
  const storage = "market.pending.v2." + s.userId;
  const now = Date.now();
  let list = (wx.getStorageSync(storage) || []).filter(
    (x) =>
      x &&
      (!x.createdAt || now - x.createdAt < pendingTtlFor(x.name || "")),
  );
  const fingerprint = fingerprintPayload(body);
  const explicitKey =
    options && typeof options.idempotencyKey === "string"
      ? options.idempotencyKey.trim()
      : "";
  let entry = null;
  if (!explicitKey) {
    entry = list.find(
      (x) =>
        x.scope === scope && x.name === name && x.fingerprint === fingerprint,
    );
    if (!entry) {
      if (list.length >= 60)
        return Promise.reject(new Error("待确认操作较多，请先刷新核对订单记录"));
      entry = { scope, name, fingerprint, key: uid(), createdAt: now };
      list.push(entry);
      safeSavePending(storage, list);
    }
  }
  const keyToSend = explicitKey || entry.key;
  return request("/api/commands/" + name, "POST", body, {
    "Idempotency-Key": keyToSend,
  })
    .then((result) => {
      if (
        RECEIPT_ID_REQUIRED_COMMANDS.has(name) &&
        (!result ||
          typeof result !== "object" ||
          typeof result.id !== "string" ||
          !result.id.trim())
      ) {
        throw malformedResponseError(200);
      }
      if (!explicitKey && isSessionCurrent(reqEpoch, reqToken)) {
        list = (wx.getStorageSync(storage) || []).filter(
          (x) => x && x.key !== entry.key,
        );
        safeSavePending(storage, list);
      }
      return result;
    })
    .catch((e) => {
      const classified = classifyCommandError(e, {
        isRecoveryReplay: Boolean(options && options.isRecoveryReplay),
      });
      if (
        !explicitKey &&
        classified.shouldReleaseKey &&
        isSessionCurrent(reqEpoch, reqToken)
      ) {
        list = (wx.getStorageSync(storage) || []).filter(
          (x) => x && x.key !== entry.key,
        );
        safeSavePending(storage, list);
      }
      throw e;
    });
}
function requireLogin() {
  if (session()) return true;
  go("/pages/login/index");
  return false;
}
async function page(view, extra = {}) {
  const query = Object.assign({ view, scope: "buyer" }, extra);
  const qs = Object.keys(query)
    .filter((k) => query[k] !== undefined && query[k] !== null && query[k] !== "")
    .map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(query[k]))
    .join("&");
  const res = await request("/api/query?" + qs);
  return {
    items: Array.isArray(res && res.items) ? res.items : [],
    nextCursor: (res && res.nextCursor) || "",
  };
}
async function all(view, extra = {}) {
  let cursor = "";
  const items = [];
  for (let n = 0; n < 20; n++) {
    const p = await page(view, Object.assign({}, extra, cursor ? { cursor } : {}));
    items.push(...p.items);
    if (!p.nextCursor) return items;
    cursor = p.nextCursor;
  }
  throw new Error("记录较多，仅展示近期记录");
}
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
  session,
  setSession,
  clearSession,
  requireLogin,
  loginRequired,
  page,
  all,
  upload,
  url,
  cachedOrderMedia,
  downloadOrderMedia,
  shipmentTracking,
  openEvidencePdf,
  classifyCommandError,
  isStaleSessionError,
  uid,
  HIGH_STAKES_PENDING_TTL_MS,
};
