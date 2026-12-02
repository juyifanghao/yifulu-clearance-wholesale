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
/** @typedef {{scope: string, name: string, fingerprint: string, key: string, createdAt?: number}} PendingCommand */
function session() {
  return /** @type {Session} */ (wx.getStorageSync(SESSION)) || null;
}
function setSession(value) {
  wx.setStorageSync(SESSION, value);
}
const orderMediaTempCache = new Map();

function clearSession() {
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
/**
 * @template [T=unknown]
 * @param {string} path
 * @param {WxMethod} [method]
 * @param {unknown} [data]
 * @param {Record<string, string>} [headers]
 * @returns {Promise<T>}
 */
function request(path, method = "GET", data, headers = {}) {
  return new Promise((resolve, reject) => {
    const s = session();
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
        if (r.statusCode >= 200 && r.statusCode < 300)
          return resolve(r.data && r.data.data);
        if (
          path === "/api/health" &&
          r.statusCode === 503 &&
          r.data &&
          r.data.data &&
          typeof r.data.data === "object"
        )
          return resolve(r.data.data);
        const error = errors.fromResponse(r.statusCode, r.data);
        if (r.statusCode === 401) clearSession();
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
        /** @type {Error & {network?: boolean}} */
        const e = new Error(msg);
        e.network = true;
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
  /** @type {Error & {code?: string, status?: number, ref?: string, loginRequired?: boolean}} */
  const e = new Error(errors.message("LOGIN_REQUIRED", 401));
  e.code = "LOGIN_REQUIRED";
  e.status = 401;
  e.ref = "";
  e.loginRequired = true;
  return e;
}
const PENDING_TTL_MS = 30 * 60 * 1000;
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
function command(name, body, scope = name) {
  if (!commands.ALL.includes(name)) {
    return Promise.reject(new Error("暂不支持此操作，请刷新重试"));
  }
  const s = session();
  if (!s) return Promise.reject(loginRequired());
  const storage = "market.pending.v2." + s.userId;
  const now = Date.now();
  let list = (/** @type {PendingCommand[]} */ (wx.getStorageSync(storage)) || []).filter(
    (x) => x && (!x.createdAt || now - x.createdAt < PENDING_TTL_MS),
  );
  const fingerprint = fingerprintPayload(body);
  let entry = list.find(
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
  return request("/api/commands/" + name, "POST", body, {
    "Idempotency-Key": entry.key,
  })
    .then((result) => {
      list = (/** @type {PendingCommand[]} */ (wx.getStorageSync(storage)) || []).filter(
        (x) => x && x.key !== entry.key,
      );
      safeSavePending(storage, list);
      return result;
    })
    .catch((e) => {
      if (!e.network && e.status < 500) {
        list = (/** @type {PendingCommand[]} */ (wx.getStorageSync(storage)) || []).filter(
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
    /** @type {{items: unknown[], nextCursor?: string}} */
    const page = await request("/api/query?" + qs);
    items.push(...page.items);
    if (!page.nextCursor) return items;
    cursor = page.nextCursor;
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
  all,
  upload,
  url,
  cachedOrderMedia,
  downloadOrderMedia,
  shipmentTracking,
  openEvidencePdf,
};
