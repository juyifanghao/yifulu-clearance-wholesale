const config = require("../config");
const commands = require("../generated/commands");
const SESSION = "market.session.v2";
function session() {
  return wx.getStorageSync(SESSION) || null;
}
function setSession(value) {
  wx.setStorageSync(SESSION, value);
}
function clearSession() {
  wx.removeStorageSync(SESSION);
}
function url(path) {
  return config.apiBase.replace(/\/$/, "") + path;
}
function request(path, method = "GET", data, headers = {}) {
  return new Promise((resolve, reject) => {
    const s = session();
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
      success(r) {
        if (r.statusCode >= 200 && r.statusCode < 300)
          return resolve(r.data && r.data.data);
        const value = r.data || {};
        const error = new Error(
          (value.code || "HTTP_" + r.statusCode) +
            (value.requestId ? " · " + value.requestId : ""),
        );
        error.code = value.code;
        error.status = r.statusCode;
        if (r.statusCode === 401) clearSession();
        reject(error);
      },
      fail() {
        const e = new Error("网络未确认结果。请重试原操作，不要重新创建交易。");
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
function command(name, body, scope = name) {
  if (!commands.ALL.includes(name)) {
    return Promise.reject(new Error("UNKNOWN_COMMAND_" + name));
  }
  const s = session();
  if (!s) return Promise.reject(new Error("请先登录新小程序"));
  const storage = "market.pending.v2." + s.userId;
  let list = wx.getStorageSync(storage) || [];
  const fingerprint = JSON.stringify(body);
  let entry = list.find(
    (x) =>
      x.scope === scope && x.name === name && x.fingerprint === fingerprint,
  );
  if (!entry) {
    if (list.length >= 60)
      return Promise.reject(new Error("待确认操作过多，请先核对订单记录"));
    entry = { scope, name, fingerprint, key: uid() };
    list.push(entry);
    wx.setStorageSync(storage, list);
  }
  return request("/api/commands/" + name, "POST", body, {
    "Idempotency-Key": entry.key,
  })
    .then((result) => {
      list = (wx.getStorageSync(storage) || []).filter(
        (x) => x.key !== entry.key,
      );
      wx.setStorageSync(storage, list);
      return result;
    })
    .catch((e) => {
      if (!e.network && e.status < 500) {
        list = (wx.getStorageSync(storage) || []).filter(
          (x) => x.key !== entry.key,
        );
        wx.setStorageSync(storage, list);
      }
      throw e;
    });
}
function requireLogin() {
  if (session()) return true;
  wx.navigateTo({ url: "/pages/login/index" });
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
    const page = await request("/api/query?" + qs);
    items.push(...page.items);
    if (!page.nextCursor) return items;
    cursor = page.nextCursor;
  }
  throw new Error("数据超过当前页面上限，请使用分页查询，不显示不完整汇总");
}
async function upload(purpose) {
  const chosen = await new Promise((resolve, reject) =>
    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      success: resolve,
      fail: reject,
    }),
  );
  const file = chosen.tempFiles[0];
  if (file.size > 2 * 1024 * 1024)
    throw new Error("图片不得超过2MiB，请先压缩为JPEG或PNG");
  const bytes = wx.getFileSystemManager().readFileSync(file.tempFilePath);
  const data = new Uint8Array(bytes);
  let mediaType;
  if (data[0] === 0x89 && data[1] === 0x50) mediaType = "image/png";
  else if (data[0] === 0xff && data[1] === 0xd8) mediaType = "image/jpeg";
  else throw new Error("仅支持JPEG/PNG");
  return command(
    "evidence.upload",
    { mediaType, base64: wx.arrayBufferToBase64(bytes), purpose },
    "upload." + uid(),
  );
}
module.exports = {
  request,
  command,
  session,
  setSession,
  clearSession,
  requireLogin,
  all,
  upload,
  url,
};
