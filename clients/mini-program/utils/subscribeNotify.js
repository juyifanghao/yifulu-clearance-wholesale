/** @module subscribeNotify
 * Best-effort WeChat Mini-Program subscribe message opt-in helper.
 */

const MAX_SUBSCRIBE_TEMPLATES_PER_CALL = 3;

/** @type {Record<string, any> | null} */
let cachedSubscribeHealth = null;
/** @type {Promise<Record<string, any> | null> | null} */
let inflightSubscribeHealth = null;

/**
 * Update module-level cached `/api/health` payload for synchronous tap-time subscribe checks.
 * @param {Record<string, any> | null | undefined} health
 * @returns {Record<string, any> | null}
 */
function setCachedSubscribeHealth(health) {
  if (health && typeof health === "object") {
    cachedSubscribeHealth = health;
    return cachedSubscribeHealth;
  }
  if (health === null) {
    cachedSubscribeHealth = null;
    inflightSubscribeHealth = null;
  }
  return cachedSubscribeHealth;
}

/**
 * Read module-level cached `/api/health` payload synchronously.
 * @returns {Record<string, any> | null}
 */
function getCachedSubscribeHealth() {
  return cachedSubscribeHealth;
}

/**
 * Pick configured, non-empty, deduplicated WeChat subscribe template IDs matching `templateKeys`,
 * capped at WeChat's 3-template per-call limit.
 * @param {{ wechatSubscribeTemplates?: Record<string, string> | null } | null | undefined} health
 * @param {string[] | null | undefined} templateKeys
 * @returns {string[]}
 */
function resolveSubscribeTemplateIds(health, templateKeys) {
  if (!health || typeof health !== "object" || !Array.isArray(templateKeys)) {
    return [];
  }
  const templates = health.wechatSubscribeTemplates;
  if (!templates || typeof templates !== "object") {
    return [];
  }
  /** @type {string[]} */
  const tmplIds = [];
  const seen = new Set();
  for (const rawKey of templateKeys) {
    if (tmplIds.length >= MAX_SUBSCRIBE_TEMPLATES_PER_CALL) {
      break;
    }
    const key = typeof rawKey === "string" ? rawKey.trim() : "";
    if (!key) continue;
    const rawId = templates[key];
    const tmplId = typeof rawId === "string" ? rawId.trim() : "";
    if (!tmplId || seen.has(tmplId)) continue;
    seen.add(tmplId);
    tmplIds.push(tmplId);
  }
  return tmplIds;
}

/**
 * Request WeChat Mini-Program subscribe message authorization for `templateKeys`.
 * Resolves cleanly as a no-op when unconfigured, unsupported, or declined so core actions are never blocked.
 * NOTE: `wx.requestSubscribeMessage` is invoked synchronously within the returned Promise executor,
 * so callers inside tap handlers MUST pass synchronously cached `health` before any `await`.
 * @param {{ wechatSubscribeTemplates?: Record<string, string> | null } | null | undefined} health
 * @param {string[] | null | undefined} templateKeys
 * @returns {Promise<{ requested: boolean, tmplIds: string[], result?: Record<string, any> }>}
 */
function requestSubscribeForKeys(health, templateKeys) {
  const tmplIds = resolveSubscribeTemplateIds(health, templateKeys);
  const wxRuntime = /** @type {any} */ (typeof wx !== "undefined" ? wx : null);
  if (
    tmplIds.length === 0 ||
    !wxRuntime ||
    typeof wxRuntime.requestSubscribeMessage !== "function"
  ) {
    return Promise.resolve({ requested: false, tmplIds: [] });
  }
  return new Promise((resolve) => {
    let settled = false;
    /** @param {{ requested: boolean, tmplIds: string[], result?: Record<string, any> }} outcome */
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      resolve(outcome);
    };
    try {
      const maybePromise = wxRuntime.requestSubscribeMessage({
        tmplIds,
        /** @param {Record<string, any>} res */
        success(res) {
          finish({ requested: true, tmplIds, result: res || {} });
        },
        fail() {
          finish({ requested: false, tmplIds });
        },
      });
      if (maybePromise && typeof maybePromise.then === "function") {
        maybePromise.then(
          (/** @type {any} */ res) =>
            finish({ requested: true, tmplIds, result: res || {} }),
          () => finish({ requested: false, tmplIds }),
        );
      }
    } catch (ignored) {
      finish({ requested: false, tmplIds });
    }
  });
}

/**
 * Synchronous-entry tap-handler helper for `wx.requestSubscribeMessage`.
 * Never awaits `/api/health` before invoking `wx.requestSubscribeMessage` (which would drop the
 * WeChat user TAP gesture token). When cached health is missing at tap time, fires background
 * prefetch and skips prompting on this tap.
 * @param {Record<string, any> | null | undefined} page
 * @param {{ request?: (path: string) => Promise<any> } | null | undefined} api
 * @param {string[] | null | undefined} templateKeys
 * @returns {Promise<{ requested: boolean, tmplIds: string[], result?: Record<string, any> }>}
 */
function requestSubscribeFromTap(page, api, templateKeys) {
  const health =
    (page && page._subscribeHealth && typeof page._subscribeHealth === "object"
      ? page._subscribeHealth
      : null) || getCachedSubscribeHealth();
  if (!health) {
    prefetchSubscribeHealth(page, api);
    return Promise.resolve({ requested: false, tmplIds: [] });
  }
  if (page && !page._subscribeHealth) {
    page._subscribeHealth = health;
  }
  return requestSubscribeForKeys(health, templateKeys);
}

/**
 * Fetch and cache `/api/health` on `page._subscribeHealth` and module cache when `wx.requestSubscribeMessage` is supported.
 * @param {Record<string, any> | null | undefined} page
 * @param {{ request?: (path: string) => Promise<any> } | null | undefined} api
 * @returns {Promise<Record<string, any> | null>}
 */
async function loadSubscribeHealth(page, api) {
  const wxRuntime = /** @type {any} */ (typeof wx !== "undefined" ? wx : null);
  if (!wxRuntime || typeof wxRuntime.requestSubscribeMessage !== "function") {
    return null;
  }
  const existing =
    (page && page._subscribeHealth && typeof page._subscribeHealth === "object"
      ? page._subscribeHealth
      : null) || getCachedSubscribeHealth();
  if (existing) {
    setCachedSubscribeHealth(existing);
    if (page && !page._subscribeHealth) {
      page._subscribeHealth = existing;
    }
    return existing;
  }
  if (!api || typeof api.request !== "function") {
    return null;
  }
  if (!inflightSubscribeHealth) {
    inflightSubscribeHealth = Promise.resolve()
      .then(() => api.request("/api/health"))
      .then((health) => {
        if (health && typeof health === "object") {
          setCachedSubscribeHealth(health);
          return health;
        }
        return null;
      })
      .catch(() => null)
      .finally(() => {
        inflightSubscribeHealth = null;
      });
  }
  const health = await inflightSubscribeHealth;
  if (health && page) {
    page._subscribeHealth = health;
  }
  return health;
}

/**
 * Fire-and-forget pre-warm of `/api/health` so tap handlers can invoke `wx.requestSubscribeMessage` synchronously.
 * @param {Record<string, any> | null | undefined} page
 * @param {{ request?: (path: string) => Promise<any> } | null | undefined} api
 */
function prefetchSubscribeHealth(page, api) {
  const wxRuntime = /** @type {any} */ (typeof wx !== "undefined" ? wx : null);
  if (!wxRuntime || typeof wxRuntime.requestSubscribeMessage !== "function") {
    return;
  }
  const existing =
    (page && page._subscribeHealth && typeof page._subscribeHealth === "object"
      ? page._subscribeHealth
      : null) || getCachedSubscribeHealth();
  if (existing) {
    setCachedSubscribeHealth(existing);
    if (page && !page._subscribeHealth) {
      page._subscribeHealth = existing;
    }
    return;
  }
  loadSubscribeHealth(page, api).catch(() => {});
}

module.exports = {
  MAX_SUBSCRIBE_TEMPLATES_PER_CALL,
  setCachedSubscribeHealth,
  getCachedSubscribeHealth,
  resolveSubscribeTemplateIds,
  requestSubscribeForKeys,
  requestSubscribeFromTap,
  loadSubscribeHealth,
  prefetchSubscribeHealth,
};
