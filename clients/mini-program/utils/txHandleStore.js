/** @typedef {{v: number, userId: string, command: string, key: string, createdAt: number, quoteId?: string, quoteExpiresAt?: string, fromCart?: boolean, summary?: string}} TxHandle */

const TX_HANDLE_PREFIX = "market.txHandle.v2.";
/** @type {Map<string, TxHandle>} */
const memoryTxHandles = new Map();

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

/**
 * @param {any} input
 * @returns {TxHandle | null}
 */
function sanitizeTxHandle(input) {
  if (!input || typeof input !== "object") return null;
  const userId = String(input.userId || "").trim();
  const commandName = String(input.command || "").trim();
  const key = String(input.key || "").trim();
  if (!userId || !commandName || !key) return null;
  /** @type {TxHandle} */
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

/**
 * @param {any} input
 * @returns {TxHandle | null}
 */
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

/**
 * @param {string} userId
 * @param {string} key
 */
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

/**
 * @param {string} userId
 * @param {string} [commandName]
 * @returns {TxHandle[]}
 */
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

module.exports = {
  fnvHash,
  parseTxOutcome,
  classifyCommandOutcome,
  saveTxHandle,
  removeTxHandle,
  listTxHandles,
};
