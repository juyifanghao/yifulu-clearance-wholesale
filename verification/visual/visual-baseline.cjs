"use strict";
/**
 * 易富路 B2B 前端视觉基线录制与回归比对工具（Phase-0 visual-baseline）。
 *
 * 使用方式：
 *   node verification/visual/visual-baseline.cjs record [选项]
 *   node verification/visual/visual-baseline.cjs compare [选项]
 *
 * 核心稳定性措施：
 * 1. 通过 context.addInitScript 固定浏览器时钟（Date / Date.now），避免相对时间与日期漂移；
 * 2. 注入防光标闪烁样式并使用 Playwright animations: "disabled" 关闭全部动画/过渡；
 * 3. 等待字体加载、可见图片解码、网络空闲（非 loading 态）及双动画帧渲染完成；
 * 4. 对随机 ID（.copy-id-pill 与常见主键格式）和时间戳文本节点自动添加视觉遮罩（mask）。
 */

const fs = require("node:fs");
const path = require("node:path");
const {
  DEFAULT_MAX_DIFF_PIXELS,
  DEFAULT_MAX_DIFF_RATIO,
  DEFAULT_PIXEL_THRESHOLD,
  comparePngBuffers,
  decodePng,
  sha256Hex,
} = require("./png-diff.cjs");
const {
  DEFAULT_FIXTURE_SNAPSHOT_DIR,
  ROOT,
  loadPlaywright,
  normalizeApiResponseJson,
  resolveChromeExecutable,
  startVisualDemoServer,
} = require("./server-harness.cjs");
const { buildScenarios } = require("./scenarios.cjs");

const DEFAULT_FIXED_TIME = "2026-12-05T02:00:00.000Z";
const DEFAULT_PORT = 18084;
const DEFAULT_DATA_DIR = path.join(ROOT, "runtime-data/phase0-visual-baseline");
const DEFAULT_BASELINE_DIR = path.join(__dirname, "baselines");
const DEFAULT_MANIFEST_PATH = path.join(__dirname, "manifest.json");
const DEFAULT_OUTPUT_DIR = path.join(ROOT, "verification/results/visual-diff");
const MAX_COMMIT_BYTES = 40 * 1024 * 1024;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

function parseArgs(argv) {
  const args = argv.slice(2);
  const mode = args[0];
  if (mode !== "record" && mode !== "compare") {
    throw new Error(
      "用法: node verification/visual/visual-baseline.cjs <record|compare> [--port 18084] [--data-dir <dir>] [--fixture-dir <dir>] [--baseline-dir <dir>] [--manifest <file>] [--output-dir <dir>] [--filter <regex>] [--pixel-threshold 0.08] [--max-diff-ratio 0.00005] [--max-diff-pixels 16] [--include-aa] [--inject-css <css>] [--fresh-data] [--rebuild]",
    );
  }

  const opts = {
    mode,
    port: Number(process.env.VISUAL_PORT || DEFAULT_PORT),
    dataDir: process.env.VISUAL_DATA_DIR || DEFAULT_DATA_DIR,
    fixtureDir: process.env.VISUAL_FIXTURE_DIR || DEFAULT_FIXTURE_SNAPSHOT_DIR,
    baselineDir: DEFAULT_BASELINE_DIR,
    manifestPath: DEFAULT_MANIFEST_PATH,
    outputDir: DEFAULT_OUTPUT_DIR,
    filter: null,
    pixelThreshold: DEFAULT_PIXEL_THRESHOLD,
    maxDiffRatio: DEFAULT_MAX_DIFF_RATIO,
    maxDiffPixels: DEFAULT_MAX_DIFF_PIXELS,
    includeAA: false,
    fixedTime: DEFAULT_FIXED_TIME,
    injectCss: "",
    freshData: false,
    rebuild: false,
    baseUrl: "",
    credentialsPath: "",
  };

  for (let i = 1; i < args.length; i += 1) {
    const flag = args[i];
    const next = () => {
      i += 1;
      if (i >= args.length) throw new Error(`参数 ${flag} 缺少取值`);
      return args[i];
    };
    if (flag === "--port") opts.port = Number(next());
    else if (flag === "--data-dir") opts.dataDir = path.resolve(next());
    else if (flag === "--fixture-dir") opts.fixtureDir = path.resolve(next());
    else if (flag === "--baseline-dir") opts.baselineDir = path.resolve(next());
    else if (flag === "--manifest") opts.manifestPath = path.resolve(next());
    else if (flag === "--output-dir") opts.outputDir = path.resolve(next());
    else if (flag === "--filter") opts.filter = new RegExp(next(), "i");
    else if (flag === "--pixel-threshold") opts.pixelThreshold = Number(next());
    else if (flag === "--max-diff-ratio") opts.maxDiffRatio = Number(next());
    else if (flag === "--max-diff-pixels") opts.maxDiffPixels = Number(next());
    else if (flag === "--include-aa") opts.includeAA = true;
    else if (flag === "--fixed-time") opts.fixedTime = next();
    else if (flag === "--inject-css") opts.injectCss = next();
    else if (flag === "--inject-css-file") {
      opts.injectCss = fs.readFileSync(path.resolve(next()), "utf8");
    } else if (flag === "--base-url") opts.baseUrl = next();
    else if (flag === "--credentials") opts.credentialsPath = path.resolve(next());
    else if (flag === "--fresh-data") opts.freshData = true;
    else if (flag === "--rebuild") opts.rebuild = true;
    else throw new Error(`未知参数: ${flag}`);
  }

  return opts;
}

/**
 * 在页面内标注真实可见的随机主键、短单号、自提码、看板日期坐标轴与时间戳节点。
 * 严格沿祖先链求取所有 overflow 裁切容器交集，完全被裁切或溢出覆盖邻列的元素绝不加遮罩，
 * 避免 Playwright 原生 mask 越界遮盖真实金额与状态列。
 */
async function tagDynamicRegions(page) {
  await page.evaluate(() => {
    const DYNAMIC_PATTERNS = [
      // YYYY-MM-DD HH:MM(:SS)? 或独立日期（排除商品型号中纯数字）
      /\b20\d{2}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?\b/,
      // 后端全部 24 类随机聚合主键（下划线 _ 与连字符 - 均支持）
      /\b(?:as|audit|bind|checkout|chk|disp|dsp|ev|evt|file|inq|inv|invp|lot|lst|mer|mix|off|ord|pay|pp|quo|quote|rec|ref|rev|role|ship|shp|sup|usr|vch|voucher|wb|wxship)[_-][a-zA-Z0-9_-]{4,}\b/i,
      // 模拟电子面单运单号
      /\b(?:SF|YT|ZT|YD|JD|EMS|ZTO)\d{8,}\b/i,
      // 采购商随机 6 位短码（如 采购商 #CF024B）
      /#[0-9A-F]{6}\b/,
    ];
    const EXPLICIT_MASK_SELECTOR = [
      ".copy-id-pill",
      ".sf-staff-id-code",
      "time",
      ".sf-order-no b",
      ".sf-pickup-digits strong",
      ".chart-x-labels",
      ".chart-labels",
    ].join(", ");
    const SKIP_TAGS = new Set([
      "SCRIPT",
      "STYLE",
      "NOSCRIPT",
      "SVG",
      "PATH",
      "BUTTON",
      "H1",
      "H2",
      "H3",
      "NAV",
      "INPUT",
      "TEXTAREA",
      "SELECT",
    ]);
    const CLIP_OVERFLOWS = new Set(["hidden", "clip", "auto", "scroll", "overlay"]);

    function isVisibleWithinOverflowAncestors(el) {
      const ownStyle = window.getComputedStyle(el);
      if (
        ownStyle.display === "none" ||
        ownStyle.visibility === "hidden" ||
        parseFloat(ownStyle.opacity || "1") <= 0
      ) {
        return false;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return false;

      let visLeft = rect.left;
      let visRight = rect.right;
      let visTop = rect.top;
      let visBottom = rect.bottom;

      let cur = el.parentElement;
      while (cur && cur !== document.documentElement) {
        const cs = window.getComputedStyle(cur);
        const cr = cur.getBoundingClientRect();
        if (CLIP_OVERFLOWS.has(cs.overflowX)) {
          visLeft = Math.max(visLeft, cr.left);
          visRight = Math.min(visRight, cr.right);
        }
        if (CLIP_OVERFLOWS.has(cs.overflowY)) {
          visTop = Math.max(visTop, cr.top);
          visBottom = Math.min(visBottom, cr.bottom);
        }
        if (visRight - visLeft < 1 || visBottom - visTop < 1) {
          return false;
        }
        cur = cur.parentElement;
      }

      const totalArea = rect.width * rect.height;
      const visibleArea = (visRight - visLeft) * (visBottom - visTop);
      const clippedOut =
        rect.right - visRight > 2 ||
        visLeft - rect.left > 2 ||
        rect.bottom - visBottom > 2 ||
        visTop - rect.top > 2;
      if (clippedOut && visibleArea < totalArea * 0.5) {
        return false;
      }
      return true;
    }

    for (const prev of document.querySelectorAll('[data-visual-mask="true"]')) {
      prev.removeAttribute("data-visual-mask");
    }

    for (const el of document.querySelectorAll(EXPLICIT_MASK_SELECTOR)) {
      if (!(el instanceof HTMLElement)) continue;
      if (isVisibleWithinOverflowAncestors(el)) {
        el.setAttribute("data-visual-mask", "true");
      }
    }

    const all = document.querySelectorAll("body *");
    for (const el of all) {
      if (!(el instanceof HTMLElement)) continue;
      if (el.getAttribute("data-visual-mask") === "true") continue;
      if (SKIP_TAGS.has(el.tagName)) continue;
      if (el.children.length > 0) continue;
      const text = (el.textContent || "").trim();
      if (!text || text.length > 128) continue;
      if (
        DYNAMIC_PATTERNS.some((re) => re.test(text)) &&
        isVisibleWithinOverflowAncestors(el)
      ) {
        el.setAttribute("data-visual-mask", "true");
      }
    }
  });
}

/**
 * 等待字体、可见图片、页面布局及双动画帧稳定。
 */
async function waitPageStable(page, { isLoadingState = false } = {}) {
  if (!isLoadingState) {
    try {
      await page.waitForLoadState("networkidle", { timeout: 10000 });
    } catch {
      // 个别页面如有长连接或慢接口，超时后继续进行 DOM 稳定检查
    }
    // 若常规态短暂出现加载中遮罩，等待其消失
    try {
      await page.waitForFunction(
        () => !document.querySelector(".live-loading, .sf-cold-loading-wrap"),
        { timeout: 10000 },
      );
    } catch {
      // 超时则由后续断言或截图暴露
    }
  }

  await page.evaluate(async () => {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
    const imgs = Array.from(document.querySelectorAll("img"));
    await Promise.all(
      imgs.map(
        (img) =>
          new Promise((resolve) => {
            if (img.complete) return resolve();
            const done = () => resolve();
            img.addEventListener("load", done, { once: true });
            img.addEventListener("error", done, { once: true });
            setTimeout(done, 4000);
          }),
      ),
    );
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });

  // 额外缓冲 120ms，确保异步渲染与滚动条状态收敛
  await page.waitForTimeout(120);
}

/**
 * 针对单个场景 + 单个视口创建隔离 Context 并采集确定性 PNG Buffer。
 */
async function captureShot(browser, fixture, scenario, viewport, opts) {
  const fixedMs = Date.parse(opts.fixedTime);
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    colorScheme: "light",
    reducedMotion: "reduce",
    bypassCSP: true,
  });

  // 1. 注入固定系统时钟 + 预置角色会话 Token（避免页面重定向抖动）
  const token = scenario.role ? fixture.tokens[scenario.role] : "";
  await context.addInitScript(
    ({ ms, tok }) => {
      const RealDate = Date;
      function FixedDate(...args) {
        if (!(this instanceof FixedDate)) {
          return new RealDate(ms).toString();
        }
        if (args.length === 0) {
          return new RealDate(ms);
        }
        return new RealDate(...args);
      }
      FixedDate.prototype = RealDate.prototype;
      Object.setPrototypeOf(FixedDate, RealDate);
      FixedDate.now = () => ms;
      FixedDate.parse = RealDate.parse;
      FixedDate.UTC = RealDate.UTC;
      window.Date = FixedDate;

      if (tok) {
        window.sessionStorage.setItem("yifulu.market.console.token", tok);
      } else {
        window.sessionStorage.removeItem("yifulu.market.console.token");
      }
      window.localStorage.removeItem("yifulu.search.history.v1");
    },
    { ms: fixedMs, tok: token },
  );

  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const pageErrors = [];
  page.on("pageerror", (err) => {
    pageErrors.push(err?.message || String(err));
  });

  try {
    // 若跨自然日或服务器时钟与基线锚点存在偏差，统一将 /api/* JSON 响应中的 ISO 时间戳
    // 与 /api/dashboard 的 generatedAt/windowStart/paidByDay 键回调至基线时间坐标，
    // 确保看板趋势、今日成交额、自提核销码、清仓倒计时与付款倒计时 100% 与基线日对齐。
    const apiReverseShiftMs = Number(fixture.apiReverseShiftMs || 0);
    const paidByDayShiftDays = Number(fixture.paidByDayShiftDays || 0);
    if (apiReverseShiftMs !== 0 || paidByDayShiftDays !== 0) {
      await page.route(/\/api\//, async (route) => {
        const reqUrl = route.request().url();
        if (/\/api\/evidence\b/.test(reqUrl)) {
          await route.fallback();
          return;
        }
        const response = await route.fetch();
        const ct = (response.headers()["content-type"] || "").toLowerCase();
        if (response.status() === 204 || !ct.includes("application/json")) {
          await route.fulfill({ response });
          return;
        }
        const json = await response.json().catch(() => null);
        if (!json || typeof json !== "object") {
          await route.fulfill({ response });
          return;
        }
        const normalized = normalizeApiResponseJson(json, {
          apiReverseShiftMs,
          paidByDayShiftDays,
        });
        const headers = { ...response.headers() };
        delete headers["content-length"];
        delete headers["Content-Length"];
        await route.fulfill({
          status: response.status(),
          headers,
          body: JSON.stringify(normalized),
        });
      });
    }

    if (typeof scenario.setupRoutes === "function") {
      await scenario.setupRoutes(page, fixture);
    }

    const url = `${fixture.baseUrl}/console/${scenario.hash || ""}`;
    await page.goto(url, { waitUntil: "domcontentloaded" });

    if (scenario.waitForSelector) {
      await page
        .locator(scenario.waitForSelector)
        .first()
        .waitFor({ state: "visible", timeout: 15000 });
    }

    await waitPageStable(page, { isLoadingState: Boolean(scenario.isLoadingState) });

    if (typeof scenario.interact === "function") {
      await scenario.interact(page, fixture);
      await waitPageStable(page, {
        isLoadingState: Boolean(
          scenario.isLoadingState || scenario.isLoadingAfterInteract,
        ),
      });
    }

    if (pageErrors.length > 0 && !scenario.allowPageError) {
      throw new Error(
        `场景 ${scenario.id} (${viewport.name}) 发生未捕获前端异常: ${pageErrors.join(" | ")}`,
      );
    }

    // 2. 注入非破坏性稳定化样式（消除光标与平滑滚动干扰，不改任何视觉颜色）
    await page.addStyleTag({
      content: `
        *, *::before, *::after {
          caret-color: transparent !important;
          scroll-behavior: auto !important;
        }
      `,
    });

    // 3. 若处于自证测试模式，通过 page.addStyleTag 注入临时 CSS
    if (opts.injectCss) {
      await page.addStyleTag({ content: opts.injectCss });
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      );
    }

    // 4. 仅对经过 overflow 可视性校验的动态节点施加遮罩，杜绝错位遮盖真实业务数据
    await tagDynamicRegions(page);
    const masks = [page.locator('[data-visual-mask="true"]')];

    const pngBuffer = await page.screenshot({
      fullPage: Boolean(scenario.fullPage),
      animations: "disabled",
      mask: masks,
      maskColor: "#CBD5E1",
      type: "png",
    });

    return pngBuffer;
  } finally {
    try {
      await page.unrouteAll({ behavior: "ignoreErrors" });
    } catch {
      // 忽略路由清理异常
    }
    await context.close();
  }
}

function shotFilename(scenario, viewport) {
  return `${scenario.id}__${viewport.name}.png`;
}

function expandPlan(scenarios, filterRegex) {
  const plan = [];
  for (const sc of scenarios) {
    for (const vp of sc.viewports) {
      const file = shotFilename(sc, vp);
      const key = `${sc.id}__${vp.name}`;
      if (
        filterRegex &&
        !filterRegex.test(key) &&
        !filterRegex.test(file) &&
        !filterRegex.test(sc.workspace) &&
        !filterRegex.test(sc.page) &&
        !filterRegex.test(sc.state)
      ) {
        continue;
      }
      plan.push({ scenario: sc, viewport: vp, file });
    }
  }
  return plan;
}

async function runRecord(browser, fixture, opts) {
  const scenarios = buildScenarios(fixture);
  const fullPlan = expandPlan(scenarios, null);
  const plan = expandPlan(scenarios, opts.filter);
  if (plan.length === 0) {
    throw new Error("没有匹配到任何可录制场景，请检查 --filter 参数");
  }

  let existingByFile = new Map();
  if (opts.filter) {
    if (!fs.existsSync(opts.manifestPath)) {
      throw new Error(
        "首次录制必须全量执行（不可带 --filter）；局部重录仅支持合并更新已有 manifest.json",
      );
    }
    const existingManifest = JSON.parse(
      fs.readFileSync(opts.manifestPath, "utf8"),
    );
    for (const item of existingManifest.entries || []) {
      existingByFile.set(item.file, item);
    }
  }

  fs.mkdirSync(opts.baselineDir, { recursive: true });
  const recordedByFile = new Map();

  console.log(
    `[visual-baseline] 开始录制 ${plan.length} 张基线截图${opts.filter ? "（局部合并更新模式）" : ""}...`,
  );
  for (let i = 0; i < plan.length; i += 1) {
    const { scenario, viewport, file } = plan[i];
    const buf = await captureShot(browser, fixture, scenario, viewport, opts);
    const decoded = decodePng(buf);
    const sha256 = sha256Hex(buf);
    const outPath = path.join(opts.baselineDir, file);
    fs.writeFileSync(outPath, buf);

    recordedByFile.set(file, {
      id: scenario.id,
      workspace: scenario.workspace,
      page: scenario.page,
      state: scenario.state,
      description: scenario.description,
      viewport: viewport.name,
      width: viewport.width,
      height: viewport.height,
      fullPage: Boolean(scenario.fullPage),
      file,
      sha256,
      bytes: buf.length,
      imgWidth: decoded.width,
      imgHeight: decoded.height,
    });
    console.log(
      `  [${String(i + 1).padStart(3, " ")}/${plan.length}] RECORD ${file} (${decoded.width}x${decoded.height}, ${(buf.length / 1024).toFixed(1)} KB)`,
    );
  }

  const entries = [];
  if (opts.filter) {
    for (const item of fullPlan) {
      const merged = recordedByFile.get(item.file) || existingByFile.get(item.file);
      if (merged) {
        entries.push(merged);
      }
    }
    for (const [file, item] of existingByFile.entries()) {
      if (!entries.some((e) => e.file === file)) {
        entries.push(item);
      }
    }
  } else {
    const validFiles = new Set();
    for (const item of fullPlan) {
      const rec = recordedByFile.get(item.file);
      if (rec) {
        entries.push(rec);
        validFiles.add(item.file);
      }
    }
    // 全量录制后清理已下线/改名的孤儿基线 PNG，保持磁盘与清单严格双射
    for (const diskFile of fs.readdirSync(opts.baselineDir)) {
      if (diskFile.endsWith(".png") && !validFiles.has(diskFile)) {
        fs.rmSync(path.join(opts.baselineDir, diskFile), { force: true });
      }
    }
  }

  const totalBytes = entries.reduce((sum, e) => sum + Number(e.bytes || 0), 0);
  const totalMB = Number((totalBytes / (1024 * 1024)).toFixed(2));
  const withinCommitLimit = totalBytes <= MAX_COMMIT_BYTES;
  const manifest = {
    schemaVersion: 1,
    fixedTime: opts.fixedTime,
    baselineDirRelative: path.relative(ROOT, opts.baselineDir).replace(/\\/g, "/"),
    withinCommitLimit,
    maxCommitMB: 40,
    totalFiles: entries.length,
    totalBytes,
    totalMB,
    entries,
  };
  fs.mkdirSync(path.dirname(opts.manifestPath), { recursive: true });
  fs.writeFileSync(
    opts.manifestPath,
    JSON.stringify(manifest, null, 2) + "\n",
    "utf8",
  );

  console.log(
    `[visual-baseline] 录制完成：清单共 ${entries.length} 张（本次写入 ${recordedByFile.size} 张），总大小 ${totalMB} MB（40MB 提交阈值：${withinCommitLimit ? "满足，可提交 PNG" : "超出，仅提交 manifest.json"}）`,
  );
  console.log(`[visual-baseline] 清单已写入: ${opts.manifestPath}`);
}

function matchesEntryFilter(entry, filterRegex) {
  if (!filterRegex) return true;
  const key = `${entry.id}__${entry.viewport}`;
  return (
    filterRegex.test(key) ||
    filterRegex.test(entry.file || "") ||
    filterRegex.test(entry.workspace || "") ||
    filterRegex.test(entry.page || "") ||
    filterRegex.test(entry.state || "")
  );
}

async function runCompare(browser, fixture, opts) {
  if (!fs.existsSync(opts.manifestPath)) {
    throw new Error(`未找到基线清单 ${opts.manifestPath}，请先执行 record 录制基线`);
  }
  const manifest = JSON.parse(fs.readFileSync(opts.manifestPath, "utf8"));
  if (!Array.isArray(manifest.entries)) {
    throw new Error(`manifest.json 格式非法：缺少 entries 数组`);
  }

  const scenarios = buildScenarios(fixture);
  const expectedPlan = expandPlan(scenarios, opts.filter);
  if (expectedPlan.length === 0) {
    throw new Error("场景清单中没有匹配 --filter 的基线定义");
  }

  const actualDir = path.join(opts.outputDir, "actual");
  const diffDir = path.join(opts.outputDir, "diff");
  fs.mkdirSync(actualDir, { recursive: true });
  fs.mkdirSync(diffDir, { recursive: true });

  const results = [];
  let passedCount = 0;
  let failedCount = 0;
  let effectiveZeroDiffCount = 0;
  let exactZeroDiffCount = 0;
  let byteIdenticalCount = 0;
  let totalDiffPixels = 0;
  let totalAaPixels = 0;

  // Fail-closed 对账：校验 manifest.entries 与 expectedPlan 严格双射，防止漏项或重复条目绕过门禁
  const expectedByFile = new Map(expectedPlan.map((item) => [item.file, item]));
  const manifestByFile = new Map();
  const filteredManifestEntries = manifest.entries.filter((entry) =>
    matchesEntryFilter(entry, opts.filter),
  );

  for (const entry of filteredManifestEntries) {
    if (!entry || typeof entry.file !== "string" || !entry.file) {
      failedCount += 1;
      results.push({
        id: entry?.id || "",
        viewport: entry?.viewport || "",
        file: entry?.file || "",
        status: "INVALID_MANIFEST_ENTRY",
        passed: false,
      });
      console.error("  [FAIL] manifest 存在缺少 file 字段的非法条目");
      continue;
    }
    if (manifestByFile.has(entry.file)) {
      failedCount += 1;
      results.push({
        id: entry.id,
        viewport: entry.viewport,
        file: entry.file,
        status: "DUPLICATE_MANIFEST_ENTRY",
        passed: false,
      });
      console.error(`  [FAIL] manifest 存在重复条目: ${entry.file}`);
      continue;
    }
    manifestByFile.set(entry.file, entry);
    if (!expectedByFile.has(entry.file)) {
      failedCount += 1;
      results.push({
        id: entry.id,
        viewport: entry.viewport,
        file: entry.file,
        status: "EXTRA_MANIFEST_ENTRY",
        passed: false,
      });
      console.error(`  [FAIL] manifest 包含未声明场景条目: ${entry.file}`);
    }
  }

  if (
    typeof manifest.totalFiles !== "number" ||
    !Number.isInteger(manifest.totalFiles) ||
    manifest.totalFiles !== manifest.entries.length
  ) {
    failedCount += 1;
    results.push({
      id: "__manifest__",
      viewport: "",
      file: path.basename(opts.manifestPath),
      status: "INVALID_MANIFEST_TOTAL",
      passed: false,
      declaredTotalFiles: manifest.totalFiles ?? null,
      actualEntriesLength: manifest.entries.length,
    });
    console.error(
      `  [FAIL] manifest.totalFiles (${manifest.totalFiles}) 缺失、非法或与 entries 数量 (${manifest.entries.length}) 不一致`,
    );
  }

  console.log(
    `[visual-baseline] 开始比对 ${expectedPlan.length} 张基线（pixelThreshold=${opts.pixelThreshold}, maxDiffRatio=${opts.maxDiffRatio}, maxDiffPixels=${opts.maxDiffPixels}, includeAA=${opts.includeAA}${opts.injectCss ? ", 已启用 --inject-css" : ""}）...`,
  );

  for (let i = 0; i < expectedPlan.length; i += 1) {
    const { scenario, viewport, file } = expectedPlan[i];
    const entry = manifestByFile.get(file);
    if (!entry) {
      failedCount += 1;
      results.push({
        id: scenario.id,
        viewport: viewport.name,
        file,
        status: "MISSING_MANIFEST_ENTRY",
        passed: false,
      });
      console.error(`  [FAIL] manifest 缺失场景基线条目: ${file}`);
      continue;
    }

    if (
      entry.id !== scenario.id ||
      entry.workspace !== scenario.workspace ||
      entry.page !== scenario.page ||
      entry.state !== scenario.state ||
      entry.viewport !== viewport.name ||
      entry.width !== viewport.width ||
      entry.height !== viewport.height ||
      typeof entry.fullPage !== "boolean" ||
      entry.fullPage !== Boolean(scenario.fullPage)
    ) {
      failedCount += 1;
      results.push({
        id: scenario.id,
        viewport: viewport.name,
        file,
        status: "INVALID_MANIFEST_ENTRY",
        passed: false,
      });
      console.error(`  [FAIL] manifest 条目元数据与场景声明不一致: ${file}`);
      continue;
    }

    if (typeof entry.sha256 !== "string" || !SHA256_HEX_RE.test(entry.sha256)) {
      failedCount += 1;
      results.push({
        id: entry.id,
        viewport: entry.viewport,
        file: entry.file,
        status: "INVALID_MANIFEST_SHA",
        passed: false,
      });
      console.error(`  [FAIL] manifest 缺少合法 64 位十六进制 sha256: ${entry.file}`);
      continue;
    }

    const baselinePath = path.join(opts.baselineDir, entry.file);
    if (!fs.existsSync(baselinePath)) {
      failedCount += 1;
      results.push({
        id: entry.id,
        viewport: entry.viewport,
        file: entry.file,
        status: "MISSING_BASELINE_FILE",
        passed: false,
      });
      console.error(`  [FAIL] 基线文件缺失: ${baselinePath}`);
      continue;
    }

    const baselineBuf = fs.readFileSync(baselinePath);
    const baselineSha = sha256Hex(baselineBuf);
    if (baselineSha !== entry.sha256.toLowerCase()) {
      failedCount += 1;
      results.push({
        id: entry.id,
        viewport: entry.viewport,
        file: entry.file,
        status: "BASELINE_SHA_MISMATCH",
        passed: false,
        expectedSha256: entry.sha256,
        actualBaselineSha256: baselineSha,
      });
      console.error(`  [FAIL] 基线哈希与 manifest 不一致: ${entry.file}`);
      continue;
    }

    const actualBuf = await captureShot(browser, fixture, scenario, viewport, opts);
    const actualSha = sha256Hex(actualBuf);
    const actualPath = path.join(actualDir, entry.file);
    fs.writeFileSync(actualPath, actualBuf);

    const cmp = comparePngBuffers(baselineBuf, actualBuf, {
      pixelThreshold: opts.pixelThreshold,
      maxDiffRatio: opts.maxDiffRatio,
      maxDiffPixels: opts.maxDiffPixels,
      includeAA: opts.includeAA,
    });

    let diffFile = null;
    if (cmp.diffPng) {
      diffFile = path.join(diffDir, entry.file);
      fs.writeFileSync(diffFile, cmp.diffPng);
    }

    totalDiffPixels += cmp.diffPixels;
    totalAaPixels += cmp.aaPixels;
    if (cmp.diffPixels === 0 && cmp.dimensionMatch) {
      effectiveZeroDiffCount += 1;
    }
    if (cmp.diffPixels === 0 && cmp.aaPixels === 0 && cmp.dimensionMatch) {
      exactZeroDiffCount += 1;
    }
    if (baselineSha === actualSha) {
      byteIdenticalCount += 1;
    }
    if (cmp.passed) {
      passedCount += 1;
    } else {
      failedCount += 1;
    }

    results.push({
      id: entry.id,
      workspace: entry.workspace,
      page: entry.page,
      state: entry.state,
      viewport: entry.viewport,
      file: entry.file,
      status: cmp.passed ? "PASS" : "DIFF",
      passed: cmp.passed,
      dimensionMatch: cmp.dimensionMatch,
      baselineSize: `${cmp.baselineWidth}x${cmp.baselineHeight}`,
      actualSize: `${cmp.actualWidth}x${cmp.actualHeight}`,
      totalPixels: cmp.totalPixels,
      diffPixels: cmp.diffPixels,
      aaPixels: cmp.aaPixels,
      diffRatio: Number(cmp.diffRatio.toFixed(6)),
      baselineSha256: baselineSha,
      actualSha256: actualSha,
      diffFile: diffFile ? path.relative(ROOT, diffFile).replace(/\\/g, "/") : null,
    });

    const tag = cmp.passed ? "PASS" : "FAIL";
    const pct = (cmp.diffRatio * 100).toFixed(4);
    const aaNote = cmp.aaPixels > 0 ? `, aaFiltered=${cmp.aaPixels}` : "";
    console.log(
      `  [${String(i + 1).padStart(3, " ")}/${expectedPlan.length}] ${tag} ${entry.file} | diffPixels=${cmp.diffPixels} (${pct}%${aaNote})${cmp.dimensionMatch ? "" : ` [尺寸变化 ${cmp.baselineWidth}x${cmp.baselineHeight} -> ${cmp.actualWidth}x${cmp.actualHeight}]`}`,
    );
  }

  const summary = {
    mode: "compare",
    fixedTime: opts.fixedTime,
    injectCssApplied: Boolean(opts.injectCss),
    thresholds: {
      pixelThreshold: opts.pixelThreshold,
      maxDiffRatio: opts.maxDiffRatio,
      maxDiffPixels: opts.maxDiffPixels,
      includeAA: opts.includeAA,
    },
    total: expectedPlan.length,
    passed: passedCount,
    failed: failedCount,
    effectiveZeroDiff: effectiveZeroDiffCount,
    exactZeroDiff: exactZeroDiffCount,
    byteIdentical: byteIdenticalCount,
    totalDiffPixels,
    totalAaPixels,
    results,
  };

  const summaryPath = path.join(opts.outputDir, "summary.json");
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + "\n", "utf8");

  console.log(
    `[visual-baseline] 比对汇总：total=${summary.total}, passed=${passedCount}, failed=${failedCount}, effectiveZeroDiff=${effectiveZeroDiffCount}, exactZeroDiff=${exactZeroDiffCount}, byteIdentical=${byteIdenticalCount}, totalDiffPixels=${totalDiffPixels}, totalAaPixels=${totalAaPixels}`,
  );
  console.log(`[visual-baseline] 摘要报告: ${summaryPath}`);

  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

async function main() {
  const opts = parseArgs(process.argv);
  const playwright = loadPlaywright();
  const executablePath = resolveChromeExecutable();

  const server = await startVisualDemoServer({
    port: opts.port,
    dataDir: opts.dataDir,
    fixtureSnapshotDir: opts.fixtureDir,
    fixedTime: opts.fixedTime,
    freshData: opts.freshData,
    syncFixtureSnapshot: opts.mode === "record" && opts.freshData,
    rebuild: opts.rebuild,
    externalBaseUrl: opts.baseUrl,
    externalCredentialsPath: opts.credentialsPath,
  });

  let browser = null;
  try {
    browser = await playwright.chromium.launch({
      headless: true,
      executablePath,
      args: [
        "--no-sandbox",
        "--disable-gpu",
        "--font-render-hinting=none",
        "--disable-lcd-text",
        "--force-color-profile=srgb",
      ],
    });

    if (opts.mode === "record") {
      await runRecord(browser, server.fixture, opts);
    } else {
      await runCompare(browser, server.fixture, opts);
    }
  } finally {
    if (browser) {
      await browser.close();
    }
    await server.stop();
  }
}

main().catch((err) => {
  console.error("[visual-baseline] 执行失败:", err?.stack || err);
  process.exit(1);
});
