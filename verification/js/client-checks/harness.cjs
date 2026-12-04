/* 使用真实客户端JS与Mock微信容器验证契约。不是微信开发者工具或浏览器真机测试。 */
const fs = require("fs"),
  path = require("path"),
  vm = require("vm"),
  assert = require("assert");
const { execSync } = require("node:child_process");
const root = path.resolve(__dirname, "../../..");
function gitHead() {
  try {
    return execSync("git rev-parse HEAD", { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}
function gitDirty() {
  try {
    return execSync("git status --porcelain", { cwd: root, encoding: "utf8" }).trim() !== "";
  } catch {
    return false;
  }
}
const mini = path.join(root, "clients/mini-program");
const webSrcRoot = path.join(root, "clients/admin-web/src");
function assertWebErrorMapping(apiSource, surface, code) {
  assert(/import\s*\{[^}]*\bunwrapJsonResponse\b[^}]*\}\s*from "[./a-zA-Z]+apiBoundary"/.test(apiSource),
    surface + " API must import the shared response boundary");
  const options = apiSource.match(/return unwrapJsonResponse<T>\(response, \{([\s\S]*?)\n  \}\)/)?.[1];
  assert(options?.includes('surface: "' + surface + '"'), surface + " API must pass its surface");
  const boundary = fs.readFileSync(path.join(webSrcRoot, "services/apiBoundary.ts"), "utf8");
  assert(/import\s*\{[^}]*\bresolveHttpErrorMessage\b[^}]*\}\s*from "..\/domain\/errorCatalog"/.test(boundary),
    "response boundary must import the catalog resolver");
  const call = boundary.match(/const message = resolveHttpErrorMessage\(\{([^}]*)\}\)/)?.[1];
  assert(call?.includes("surface: options.surface") && /\bcode\b/.test(call) &&
    boundary.includes("new Error(message)") && boundary.includes("throw error"),
    surface + " API must throw the resolved HTTP error");
  const catalog = fs.readFileSync(path.join(webSrcRoot, "domain/errorCatalog.ts"), "utf8");
  const base = catalog.match(/export const BASE_ERROR_MESSAGES[^=]*= Object\.freeze\(\{([\s\S]*?)\n\}\);/)?.[1];
  assert(new RegExp('^  ' + code + ':\\s*"[^"]+"', "m").test(base), "catalog must define " + code);
}

function listWebDirFiles(relDir) {
  const fullDir = path.join(webSrcRoot, relDir);
  if (!fs.existsSync(fullDir)) return [];
  const results = [];
  function walk(dir, relPrefix) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const nextRel = `${relPrefix}/${entry.name}`;
      const nextFull = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(nextFull, nextRel);
      } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
        results.push([nextRel, fs.readFileSync(nextFull, "utf8")]);
      }
    }
  }
  walk(fullDir, relDir);
  return results;
}
function readWebBundle(entryRel, subDirRel) {
  const parts = [fs.readFileSync(path.join(webSrcRoot, entryRel), "utf8")];
  for (const [, text] of listWebDirFiles(subDirRel)) {
    parts.push(text);
  }
  return parts.join("\n");
}
function createRunner() {
  const startedAt = new Date().toISOString();
  let pass = 0,
    fail = 0;
  const rows = [];
  async function test(id, name, fn) {
    try {
      await fn();
      pass++;
      rows.push({ id, name, result: "PASS" });
      console.log("PASS", id, name);
    } catch (e) {
      fail++;
      rows.push({ id, name, result: "FAIL", error: e.message });
      console.log("FAIL", id, name, e.stack);
    }
  }
  function getSummary() {
    return {
      passed: pass,
      failed: fail,
      commit: gitHead(),
      dirty: gitDirty(),
      startedAt,
      finishedAt: new Date().toISOString(),
      environment:
        "Node VM with actual client JS and Mock wx/API. NOT WeChat Developer Tools, NOT browser UI acceptance.",
      checks: rows.slice(),
    };
  }
  return { test, getSummary };
}
function loadModule(relPath, customRequire, extraGlobals = {}) {
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(mini, relPath), "utf8"),
    Object.assign(
      {
        module,
        exports: module.exports,
        require: customRequire,
        console,
        Uint8Array,
        Promise,
        Date,
        Math,
        Number,
        String,
        Boolean,
        Object,
        Array,
        Set,
        Map,
        Error,
        JSON,
        encodeURIComponent,
      },
      extraGlobals,
    ),
  );
  return module.exports;
}
function mockApi(wxOverrides = {}) {
  const storage = new Map();
  const calls = [];
  const navCalls = [];
  const responses = [];
  const wx = Object.assign(
    {
      getStorageSync: (k) => storage.get(k),
      setStorageSync: (k, v) => storage.set(k, v),
      removeStorageSync: (k) => storage.delete(k),
      request: (r) => {
        calls.push(r);
        const f = responses.shift();
        if (!f) throw new Error("Missing mock response for " + r.url);
        f(r);
      },
      navigateTo: (r) => {
        const entry = Object.assign({ type: "navigateTo" }, r);
        calls.push(entry);
        navCalls.push(entry);
      },
      redirectTo: (r) => {
        const entry = Object.assign({ type: "redirectTo" }, r);
        calls.push(entry);
        navCalls.push(entry);
      },
      switchTab: (r) => {
        const entry = Object.assign({ type: "switchTab" }, r);
        calls.push(entry);
        navCalls.push(entry);
      },
    },
    wxOverrides,
  );
  const errorsMod = loadModule("utils/errors.js", () => ({}));
  const txHandleStoreMod = loadModule("utils/txHandleStore.js", () => ({}), { wx });
  const api = loadModule(
    "utils/api.js",
    (p) => {
      if (p.includes("generated/commands"))
        return require(path.join(mini, "generated/commands.js"));
      if (p.includes("errors")) return errorsMod;
      if (p.includes("txHandleStore")) return txHandleStoreMod;
      return { apiBase: "https://test.invalid/" };
    },
    { wx },
  );
  return { api, errors: errorsMod, wx, calls, navCalls, responses, storage };
}
function createScopedTimers() {
  let nextId = 1;
  const pending = new Map();
  return {
    setTimeout(callback, delay, ...args) {
      const id = nextId++;
      pending.set(id, () => callback(...args));
      return id;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
    flushTimers() {
      // Run one batch in registration order. Nested timers wait for the next flush.
      for (const [id, run] of Array.from(pending)) {
        if (pending.delete(id)) run();
      }
    },
    clearTimers() {
      pending.clear();
    },
  };
}
function createMiniResolver({ baseApi, configMod, wx, timers }) {
  const modules = new Map([["utils/api.js", baseApi], ["config.js", configMod]]);
  const miniRoot = fs.realpathSync(mini);
  const utilsRoot = path.join(miniRoot, "utils");
  const loading = new Set();
  return function resolveFrom(parent) {
    return specifier => {
      if (!/^\.\.?\//.test(specifier) || specifier.includes("\\")) {
        throw new Error("Unexpected require in " + parent + ": " + specifier);
      }
      const target = path.posix.join(path.posix.dirname(parent), specifier);
      const file = target.endsWith(".js") ? target : target + ".js";
      if (modules.has(file)) return modules.get(file);
      if (!file.startsWith("utils/")) throw new Error("Unexpected module: " + file);
      const absolute = fs.realpathSync(path.join(mini, file));
      const relative = path.relative(utilsRoot, absolute);
      if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
        throw new Error("Module outside mini-program/utils: " + file);
      }
      if (loading.has(absolute)) throw new Error("Circular mini-program require: " + parent + " -> " + file);
      loading.add(absolute);
      try {
        const value = loadModule(file, resolveFrom(file), {
          wx, setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
        });
        modules.set(file, value);
        return value;
      } finally {
        loading.delete(absolute);
      }
    };
  };
}
function mockPage(name, apiOverrides, wxExtra = {}) {
  let definition;
  const storage = new Map();
  const navCalls = [];
  const wx = Object.assign(
    {
      navigateTo(r) {
        navCalls.push(Object.assign({ type: "navigateTo" }, r));
      },
      redirectTo(r) {
        navCalls.push(Object.assign({ type: "redirectTo" }, r));
      },
      switchTab(r) {
        navCalls.push(Object.assign({ type: "switchTab" }, r));
      },
      navigateBack(r) {
        navCalls.push(Object.assign({ type: "navigateBack" }, r));
      },
      setNavigationBarTitle() {},
      stopPullDownRefresh() {},
      setStorageSync(k, v) {
        storage.set(k, v);
      },
      getStorageSync(k) {
        return storage.has(k) ? storage.get(k) : null;
      },
      removeStorageSync(k) {
        storage.delete(k);
      },
      showToast() {},
    },
    wxExtra,
  );
  const baseApi = Object.assign(
    {
      TAB_PAGES: [
        "/pages/home/index",
        "/pages/clearance/index",
        "/pages/wholesale/index",
        "/pages/cart/index",
        "/pages/orders/index",
      ],
      session: () => ({ token: "mock-token", userId: "buyer_1" }),
      requireLogin: () => true,
      url: (p) => "https://test.invalid" + p,
    },
    apiOverrides,
  );
  if (!baseApi.go) {
    baseApi.go = (targetUrl, opts = {}) => {
      const clean = String(targetUrl || "").split("?")[0];
      if (baseApi.TAB_PAGES.includes(clean)) return wx.switchTab({ url: clean });
      if (opts.redirect) return wx.redirectTo({ url: targetUrl });
      return wx.navigateTo({ url: targetUrl });
    };
  }
  const configMod = {
    apiBase: "https://test.invalid",
    allowDevelopmentPassword: false,
  };
  const timers = createScopedTimers();
  const resolveFrom = createMiniResolver({ baseApi, configMod, wx, timers });
  vm.runInNewContext(
    fs.readFileSync(path.join(mini, "pages", name, "index.js"), "utf8"),
    {
      setTimeout: timers.setTimeout,
      clearTimeout: timers.clearTimeout,
      Page: (p) => (definition = p),
      require: resolveFrom("pages/" + name + "/index.js"),
      wx,
      console,
      Date,
      Math,
      Number,
      String,
      Boolean,
      Object,
      Array,
      Promise,
      Error,
      JSON,
      encodeURIComponent,
    },
  );
  const page = Object.assign({}, definition, {
    data: structuredClone(definition.data),
    setData(p) {
      Object.assign(this.data, p);
    },
  });
  page._wx = wx;
  page._storage = storage;
  page._navCalls = navCalls;
  page._timers = timers;
  return page;
}

module.exports = {
  root,
  mini,
  webSrcRoot,
  assertWebErrorMapping,
  listWebDirFiles,
  readWebBundle,
  loadModule,
  mockApi,
  createScopedTimers,
  createMiniResolver,
  mockPage,
  createRunner,
};
