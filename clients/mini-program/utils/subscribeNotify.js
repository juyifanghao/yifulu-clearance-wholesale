/** @module subscribeNotify
 * Best-effort WeChat Mini-Program subscribe message opt-in helper.
 */

const MAX_SUBSCRIBE_TEMPLATES_PER_CALL = 3;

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
 * Fetch and cache `/api/health` on `page._subscribeHealth` only when `wx.requestSubscribeMessage` is supported.
 * @param {Record<string, any> | null | undefined} page
 * @param {{ request?: (path: string) => Promise<any> } | null | undefined} api
 * @returns {Promise<Record<string, any> | null>}
 */
async function loadSubscribeHealth(page, api) {
  const wxRuntime = /** @type {any} */ (typeof wx !== "undefined" ? wx : null);
  if (!wxRuntime || typeof wxRuntime.requestSubscribeMessage !== "function") {
    return null;
  }
  if (page && page._subscribeHealth && typeof page._subscribeHealth === "object") {
    return page._subscribeHealth;
  }
  if (!api || typeof api.request !== "function") {
    return null;
  }
  try {
    const health = await api.request("/api/health");
    if (health && typeof health === "object") {
      if (page) {
        page._subscribeHealth = health;
      }
      return health;
    }
  } catch (ignored) {
    // Health probe failure must never block buyer quote or order submission
  }
  return null;
}

/**
 * Fire-and-forget pre-warm of `/api/health` so tap handlers can invoke `wx.requestSubscribeMessage` synchronously.
 * @param {Record<string, any> | null | undefined} page
 * @param {{ request?: (path: string) => Promise<any> } | null | undefined} api
 */
function prefetchSubscribeHealth(page, api) {
  const wxRuntime = /** @type {any} */ (typeof wx !== "undefined" ? wx : null);
  if (
    !page ||
    page._subscribeHealth ||
    !wxRuntime ||
    typeof wxRuntime.requestSubscribeMessage !== "function"
  ) {
    return;
  }
  loadSubscribeHealth(page, api).catch(() => {});
}

module.exports = {
  MAX_SUBSCRIBE_TEMPLATES_PER_CALL,
  resolveSubscribeTemplateIds,
  requestSubscribeForKeys,
  loadSubscribeHealth,
  prefetchSubscribeHealth,
};
