import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const ADMIN_SRC_DIR = path.join(REPO_ROOT, "clients/admin-web/src");
const TOKENS_REL_PATH = "styles/00-design-tokens.css";
const TOKENS_ABS_PATH = path.join(ADMIN_SRC_DIR, TOKENS_REL_PATH);
const ENTRY_CSS_FILES = ["styles.css", "merchant.css", "storefront.css"];

const STOREFRONT_SCOPE_KEY = [
  ".sf-floating-market-bar",
  ".sf-modal-backdrop",
  ".sf-root",
  ".sf-standalone-auth",
].join(",");

const CONTAINER_AT_RULES = new Set([
  "@media", "@supports", "@layer", "@container", "@document",
  "@scope", "@starting-style", "@keyframes", "@-webkit-keyframes",
]);

// 匹配裸十六进制色值（3/4/6/8位）与裸颜色函数（含 CSS Color 4）
const HARDCODED_HEX_OR_FN_RE =
  /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-fA-F_-])|(?<![a-zA-Z0-9_-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix|color)\s*\(/gi;

// 可能承载颜色值的 CSS 属性（用于检测裸命名色，保留 transparent/currentColor/inherit）
const COLOR_PROP_RE =
  /^(?:--[a-zA-Z0-9_-]+|color|background(?:-(?:color|image))?|border(?:-(?:top|right|bottom|left|inline|block|start|end))?(?:-color)?|outline(?:-color)?|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|column-rule(?:-color)?|text-decoration(?:-color)?|text-emphasis(?:-color)?|scrollbar-color|stop-color|flood-color|lighting-color)$/i;

// W3C CSS Color 4 全部 148 个命名色（不含 transparent / currentcolor）
const CSS_NAMED_COLORS = new Set(
  (
    "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown " +
    "burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan " +
    "darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid " +
    "darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet " +
    "deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro " +
    "ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki " +
    "lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow " +
    "lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray " +
    "lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine " +
    "mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise " +
    "mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab " +
    "orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru " +
    "pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown " +
    "seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan " +
    "teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen"
  ).split(" "),
);

function advanceQuoted(text, i, end = text.length) {
  const quote = text[i];
  let pos = i + 1;
  while (pos < end) {
    if (text[pos] === "\\" && pos + 1 < end) {
      pos += 2;
      continue;
    }
    if (text[pos] === quote) return pos + 1;
    pos += 1;
  }
  return end;
}

function findMatchingClose(text, openIdx, openCh, closeCh, end = text.length) {
  let depth = 1;
  let pos = openIdx + 1;
  while (pos < end) {
    const ch = text[pos];
    if (ch === '"' || ch === "'") {
      pos = advanceQuoted(text, pos, end);
      continue;
    }
    if (ch === openCh) depth += 1;
    else if (ch === closeCh && --depth === 0) return pos;
    pos += 1;
  }
  return -1;
}

function splitTopLevel(text, start, end, delimiter) {
  const ranges = [];
  let segStart = start;
  let parenDepth = 0;
  let bracketDepth = 0;
  let pos = start;
  while (pos < end) {
    const ch = text[pos];
    if (ch === '"' || ch === "'") {
      pos = advanceQuoted(text, pos, end);
      continue;
    }
    if (ch === "(") parenDepth += 1;
    else if (ch === ")") parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === delimiter && parenDepth === 0 && bracketDepth === 0) {
      ranges.push([segStart, pos]);
      segStart = pos + 1;
    }
    pos += 1;
  }
  ranges.push([segStart, end]);
  return ranges;
}

function stripCssComments(cssText) {
  let out = "";
  let i = 0;
  while (i < cssText.length) {
    const ch = cssText[i];
    if (ch === '"' || ch === "'") {
      const next = advanceQuoted(cssText, i);
      out += cssText.slice(i, next);
      i = next;
      continue;
    }
    if (ch === "/" && cssText[i + 1] === "*") {
      const closeIdx = cssText.indexOf("*/", i + 2);
      const endIdx = closeIdx === -1 ? cssText.length : closeIdx + 2;
      out += cssText.slice(i, endIdx).replace(/[^\n]/g, " ");
      i = endIdx;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function maskQuotedStrings(text) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      const next = advanceQuoted(text, i);
      const inner = text.slice(i + 1, Math.max(i + 1, next - 1)).replace(/[^\n]/g, " ");
      out += ch + inner + (next > i + 1 && text[next - 1] === ch ? ch : "");
      i = next;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function collectCssFiles(dirPath, baseDir = dirPath) {
  const results = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const absPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) results.push(...collectCssFiles(absPath, baseDir));
    else if (entry.isFile() && entry.name.endsWith(".css")) {
      results.push(path.relative(baseDir, absPath).split(path.sep).join("/"));
    }
  }
  return results.sort();
}

function lineNumberAt(text, offset) {
  let line = 1;
  for (let i = 0; i < offset; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function isStorefrontCssPath(relPath) {
  return relPath === "storefront.css" || relPath.startsWith("styles/storefront/");
}

function parseDeclarations(cleaned, start, end) {
  const declarations = [];
  // splitTopLevel 会自然包含块末无分号 `;` 的最后一段声明，防止省略分号绕过校验
  for (const [sStart, sEnd] of splitTopLevel(cleaned, start, end, ";")) {
    if (!cleaned.slice(sStart, sEnd).trim()) continue;
    const parts = splitTopLevel(cleaned, sStart, sEnd, ":");
    if (parts.length < 2) continue;
    const colonIdx = parts[0][1];
    const rawProp = cleaned.slice(sStart, colonIdx);
    const prop = rawProp.trim();
    if (!prop) continue;
    const rawVal = cleaned.slice(colonIdx + 1, sEnd);
    declarations.push({
      prop,
      value: rawVal.trim(),
      propOffset: sStart + (rawProp.length - rawProp.trimStart().length),
      valueOffset: colonIdx + 1 + (rawVal.length - rawVal.trimStart().length),
      isCustomProp: prop.startsWith("--"),
    });
  }
  return declarations;
}

function parseCssRuleBlocks(cleaned, start = 0, end = cleaned.length, blocks = [], syntaxErrors = []) {
  let i = start;
  let preludeStart = start;
  let parenDepth = 0;
  while (i < end) {
    const ch = cleaned[i];
    if (ch === '"' || ch === "'") {
      i = advanceQuoted(cleaned, i, end);
      continue;
    }
    if (ch === "(") parenDepth += 1;
    else if (ch === ")") parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === ";" && parenDepth === 0) preludeStart = i + 1;
    else if (ch === "{" && parenDepth === 0) {
      const closeIdx = findMatchingClose(cleaned, i, "{", "}", end);
      if (closeIdx === -1) {
        syntaxErrors.push(`第 ${lineNumberAt(cleaned, i)} 行存在未闭合的 "{" 规则块`);
        break;
      }
      const preludeRaw = cleaned.slice(preludeStart, i);
      const prelude = preludeRaw.trim();
      const atMatch = prelude.match(/^(@[a-zA-Z-]+)/);
      if (atMatch && CONTAINER_AT_RULES.has(atMatch[1].toLowerCase())) {
        parseCssRuleBlocks(cleaned, i + 1, closeIdx, blocks, syntaxErrors);
      } else {
        const selectors = splitTopLevel(prelude, 0, prelude.length, ",")
          .map(([a, b]) => prelude.slice(a, b).trim().replace(/\s+/g, " "))
          .filter(Boolean);
        blocks.push({
          selector: prelude.replace(/\s+/g, " "),
          selectors,
          offset: preludeStart + (preludeRaw.length - preludeRaw.trimStart().length),
          declarations: parseDeclarations(cleaned, i + 1, closeIdx),
        });
      }
      i = closeIdx + 1;
      preludeStart = i;
      continue;
    }
    i += 1;
  }
  return { blocks, syntaxErrors };
}

/**
 * 括号深度匹配递归解析全部 var(--name[, fallback]) 调用，确保嵌套 fallback 内层无回退引用不会漏检。
 */
function parseVarCalls(valueText, baseOffset = 0, calls = [], syntaxErrors = []) {
  let i = 0;
  while (i < valueText.length) {
    const ch = valueText[i];
    if (ch === '"' || ch === "'") {
      i = advanceQuoted(valueText, i);
      continue;
    }
    const prev = i === 0 ? "" : valueText[i - 1];
    if ((prev === "" || !/[a-zA-Z0-9_-]/.test(prev)) && valueText.slice(i, i + 4).toLowerCase() === "var(") {
      const openParen = i + 3;
      const closeParen = findMatchingClose(valueText, openParen, "(", ")");
      if (closeParen === -1) {
        syntaxErrors.push({ offset: baseOffset + i, message: "存在未闭合的 var(...) 调用" });
        break;
      }
      const parts = splitTopLevel(valueText, openParen + 1, closeParen, ",");
      const commaIdx = parts.length > 1 ? parts[0][1] : -1;
      const nameRaw = commaIdx === -1
        ? valueText.slice(openParen + 1, closeParen)
        : valueText.slice(openParen + 1, commaIdx);
      const name = nameRaw.trim();
      if (!/^--[a-zA-Z0-9_-]+$/.test(name)) {
        syntaxErrors.push({ offset: baseOffset + i, message: `非法 var() 变量名: var(${name})` });
      } else {
        const rawFallback = commaIdx === -1 ? "" : valueText.slice(commaIdx + 1, closeParen);
        calls.push({
          name,
          offset: baseOffset + i,
          hasFallback: commaIdx !== -1 && rawFallback.trim().length > 0,
        });
        if (commaIdx !== -1 && rawFallback.length > 0) {
          parseVarCalls(rawFallback, baseOffset + commaIdx + 1, calls, syntaxErrors);
        }
      }
      i = closeParen + 1;
      continue;
    }
    i += 1;
  }
  return { calls, syntaxErrors };
}

function findHardcodedColors(cssText, relPath) {
  const cleaned = stripCssComments(cssText);
  const violations = [];
  for (const match of cleaned.matchAll(HARDCODED_HEX_OR_FN_RE)) {
    violations.push(`${relPath}:${lineNumberAt(cleaned, match.index ?? 0)} -> ${match[0]}`);
  }
  const { blocks } = parseCssRuleBlocks(cleaned);
  const wordRe = /(?<![a-zA-Z0-9_-])([a-zA-Z]+)(?![a-zA-Z0-9_-])/g;
  for (const block of blocks) {
    for (const decl of block.declarations) {
      if (!COLOR_PROP_RE.test(decl.prop)) continue;
      const valMasked = maskQuotedStrings(decl.value);
      for (const match of valMasked.matchAll(wordRe)) {
        const word = match[1];
        const lower = word.toLowerCase();
        if (!CSS_NAMED_COLORS.has(lower)) continue;
        if (lower === "tan" && valMasked[(match.index ?? 0) + word.length] === "(") continue;
        violations.push(`${relPath}:${lineNumberAt(cleaned, decl.valueOffset + (match.index ?? 0))} -> 命名色 ${word}`);
      }
    }
  }
  return violations;
}

function parseTokenScopes(tokensText) {
  const cleaned = stripCssComments(tokensText);
  const { blocks, syntaxErrors } = parseCssRuleBlocks(cleaned);
  const rootDefs = new Map();
  const storefrontDefs = new Map();
  const errors = syntaxErrors.map((msg) => `${TOKENS_REL_PATH}: ${msg}`);

  for (const block of blocks) {
    const key = [...block.selectors].sort().join(",");
    const isRoot = key === ":root";
    const isStorefront = key === STOREFRONT_SCOPE_KEY;
    if (!isRoot && !isStorefront) {
      errors.push(`${TOKENS_REL_PATH}:${lineNumberAt(cleaned, block.offset)} -> 未登记的设计变量作用域选择器: ${block.selector}`);
      continue;
    }
    const scopeName = isRoot ? ":root" : ".sf-root, .sf-standalone-auth, .sf-floating-market-bar, .sf-modal-backdrop";
    const targetMap = isRoot ? rootDefs : storefrontDefs;
    for (const decl of block.declarations) {
      if (!decl.isCustomProp) continue;
      if (targetMap.has(decl.prop)) {
        errors.push(`${TOKENS_REL_PATH}:${lineNumberAt(cleaned, decl.propOffset)} -> 作用域 [${scopeName}] 重复定义变量 ${decl.prop}`);
      } else {
        targetMap.set(decl.prop, decl);
      }
    }
  }
  return { cleaned, rootDefs, storefrontDefs, parseErrors: errors };
}

function detectVarCycles(depsMap, startKeys, label) {
  const errors = [];
  const state = new Map();
  const reported = new Set();
  function visit(name, trail) {
    const cur = state.get(name) ?? 0;
    if (cur === 2) return;
    if (cur === 1) {
      const cycle = [...trail.slice(Math.max(0, trail.indexOf(name))), name].join(" -> ");
      if (!reported.has(cycle)) {
        reported.add(cycle);
        errors.push(`设计变量循环依赖 [${label}]: ${cycle}`);
      }
      return;
    }
    state.set(name, 1);
    for (const ref of depsMap.get(name) ?? []) {
      if (depsMap.has(ref.name)) visit(ref.name, [...trail, name]);
    }
    state.set(name, 2);
  }
  for (const key of startKeys) visit(key, []);
  return errors;
}

function validateTokenScopes(tokensText) {
  const { cleaned, rootDefs, storefrontDefs, parseErrors } = parseTokenScopes(tokensText);
  const errors = [...parseErrors];

  function checkScope(scopeLabel, ownDefs, visibleDefs, forbidStorefrontLeak) {
    const depsMap = new Map();
    for (const [name, decl] of visibleDefs.entries()) {
      const { calls, syntaxErrors } = parseVarCalls(decl.value, decl.valueOffset);
      if (ownDefs.has(name)) {
        for (const err of syntaxErrors) {
          errors.push(`${TOKENS_REL_PATH}:${lineNumberAt(cleaned, err.offset)} -> ${name}: ${err.message}`);
        }
      }
      depsMap.set(name, calls);
    }
    for (const name of ownDefs.keys()) {
      for (const ref of depsMap.get(name) ?? []) {
        if (visibleDefs.has(ref.name)) continue;
        const line = lineNumberAt(cleaned, ref.offset);
        if (forbidStorefrontLeak && storefrontDefs.has(ref.name)) {
          errors.push(`${TOKENS_REL_PATH}:${line} -> 跨作用域非法引用: :root 中的 ${name} 禁止引用商城作用域变量 ${ref.name}`);
        } else {
          errors.push(`${TOKENS_REL_PATH}:${line} -> 设计变量定义悬空引用: [${scopeLabel}] ${name} 引用了未定义的 ${ref.name}`);
        }
      }
    }
    errors.push(...detectVarCycles(depsMap, ownDefs.keys(), scopeLabel));
  }

  checkScope(":root", rootDefs, rootDefs, true);
  checkScope("storefront", storefrontDefs, new Map([...rootDefs, ...storefrontDefs]), false);
  return { rootDefs, storefrontDefs, errors };
}

function findScopedUndefinedVarRefs(cssText, relPath, { rootDefs, storefrontDefs }) {
  const cleaned = stripCssComments(cssText);
  const { blocks, syntaxErrors } = parseCssRuleBlocks(cleaned);
  const violations = syntaxErrors.map((msg) => `${relPath}: ${msg}`);
  const allowStorefront = isStorefrontCssPath(relPath);
  const rootOnlySet = new Set(rootDefs.keys());
  const storefrontSet = new Set([...rootDefs.keys(), ...storefrontDefs.keys()]);

  const fileRootLocalDeps = new Map();
  for (const block of blocks) {
    if (block.selectors.length === 1 && block.selectors[0] === ":root") {
      for (const decl of block.declarations) {
        if (decl.isCustomProp) fileRootLocalDeps.set(decl.prop, parseVarCalls(decl.value, decl.valueOffset).calls);
      }
    }
  }
  if (fileRootLocalDeps.size > 0) {
    violations.push(...detectVarCycles(fileRootLocalDeps, fileRootLocalDeps.keys(), `${relPath} :root`));
  }

  for (const block of blocks) {
    const blockAllowsStorefront = allowStorefront && !block.selectors.includes(":root");
    const blockLocalDeps = new Map();
    for (const decl of block.declarations) {
      if (decl.isCustomProp) blockLocalDeps.set(decl.prop, parseVarCalls(decl.value, decl.valueOffset).calls);
    }
    if (blockLocalDeps.size > 0) {
      const merged = new Map([...fileRootLocalDeps, ...blockLocalDeps]);
      violations.push(...detectVarCycles(merged, blockLocalDeps.keys(), `${relPath} ${block.selector}`));
    }
    const allowedInBlock = new Set([
      ...(blockAllowsStorefront ? storefrontSet : rootOnlySet),
      ...fileRootLocalDeps.keys(),
      ...blockLocalDeps.keys(),
    ]);
    for (const decl of block.declarations) {
      const { calls, syntaxErrors: varErrs } = parseVarCalls(decl.value, decl.valueOffset);
      for (const err of varErrs) {
        violations.push(`${relPath}:${lineNumberAt(cleaned, err.offset)} -> ${err.message}`);
      }
      for (const ref of calls) {
        if (ref.hasFallback || allowedInBlock.has(ref.name)) continue;
        const line = lineNumberAt(cleaned, ref.offset);
        if (!blockAllowsStorefront && storefrontDefs.has(ref.name)) {
          violations.push(`${relPath}:${line} -> 跨作用域非法引用商城变量 var(${ref.name})（非商城样式或 :root 仅允许引用 :root 变量）`);
        } else {
          violations.push(`${relPath}:${line} -> 未定义设计变量 var(${ref.name})`);
        }
      }
    }
  }
  return violations;
}

test("统一设计变量文件 00-design-tokens.css 存在、作用域分离且三端入口均在首行引入", () => {
  assert.equal(fs.existsSync(TOKENS_ABS_PATH), true, `缺少统一设计变量权威文件: ${TOKENS_REL_PATH}`);
  const { rootDefs, storefrontDefs, parseErrors } = parseTokenScopes(fs.readFileSync(TOKENS_ABS_PATH, "utf8"));
  assert.equal(parseErrors.length, 0, `00-design-tokens.css 解析异常:\n${parseErrors.join("\n")}`);
  assert.ok(rootDefs.size >= 100, `00-design-tokens.css :root 定义变量过少: ${rootDefs.size}`);
  assert.ok(storefrontDefs.size >= 20, `00-design-tokens.css 商城作用域定义变量过少: ${storefrontDefs.size}`);

  for (const token of ["--primary", "--navy", "--line", "--bg", "--supplier-orange", "--supplier-ink", "--supplier-line"]) {
    assert.equal(rootDefs.has(token), true, `00-design-tokens.css :root 缺少核心主题变量 ${token}`);
  }
  for (const token of ["--sf-brand", "--sf-ink", "--sf-border", "--sf-surface"]) {
    assert.equal(storefrontDefs.has(token), true, `00-design-tokens.css 商城作用域缺少核心主题变量 ${token}`);
  }
  for (const entry of ENTRY_CSS_FILES) {
    const content = stripCssComments(fs.readFileSync(path.join(ADMIN_SRC_DIR, entry), "utf8"));
    const imports = [...content.matchAll(/@import\s+["']([^"']+)["']\s*;/g)].map((m) => m[1]);
    assert.equal(imports[0], "./styles/00-design-tokens.css", `${entry} 首条 @import 异常: ${imports[0] ?? "(无)"}`);
  }
});

test("除 00-design-tokens.css 外，全部 CSS 硬编码色值（含 hex / 颜色函数 / 命名色）严格为 0", () => {
  const cssFiles = collectCssFiles(ADMIN_SRC_DIR);
  assert.ok(cssFiles.length >= 23, `扫描到的 CSS 文件数量异常: ${cssFiles.length}`);
  const allViolations = [];
  for (const relPath of cssFiles) {
    if (relPath === TOKENS_REL_PATH) continue;
    allViolations.push(...findHardcodedColors(fs.readFileSync(path.join(ADMIN_SRC_DIR, relPath), "utf8"), relPath));
  }
  assert.equal(
    allViolations.length,
    0,
    `发现 ${allViolations.length} 处硬编码色值（仅允许在 ${TOKENS_REL_PATH} 定义）:\n${allViolations.slice(0, 30).join("\n")}`,
  );
});

test("全部 CSS 中所有 var(--xxx) 引用均遵守作用域隔离且零悬空、零循环、零重复定义", () => {
  const { rootDefs, storefrontDefs, errors: tokenErrors } = validateTokenScopes(fs.readFileSync(TOKENS_ABS_PATH, "utf8"));
  assert.equal(tokenErrors.length, 0, `00-design-tokens.css 变量依赖图与作用域校验异常:\n${tokenErrors.join("\n")}`);

  const danglingRefs = [];
  for (const relPath of collectCssFiles(ADMIN_SRC_DIR)) {
    if (relPath === TOKENS_REL_PATH) continue;
    const text = fs.readFileSync(path.join(ADMIN_SRC_DIR, relPath), "utf8");
    danglingRefs.push(...findScopedUndefinedVarRefs(text, relPath, { rootDefs, storefrontDefs }));
  }
  assert.equal(
    danglingRefs.length,
    0,
    `发现 ${danglingRefs.length} 处悬空或跨作用域 CSS 变量引用:\n${danglingRefs.slice(0, 30).join("\n")}`,
  );
});

test("门禁扫描器单元测试：忽略注释并准确检出裸色值、现代颜色函数与命名色", () => {
  const okCss = "/* #2563eb rgba(15,23,42,0.5) hsl(0,0%,0%) oklch(0.6 0.2 30) red */\n.ok { color: var(--primary); background: transparent; border-color: currentColor; }\n";
  assert.deepEqual(findHardcodedColors(okCss, "demo.css"), []);

  const badColors = [
    ".a { color: #2563eb; background: #fff; }",
    ".b { box-shadow: 0 2px 8px rgba(15, 23, 42, .12); }",
    ".c { border-color: rgb(10, 20, 30); }",
    ".d { background: hsla(210, 50%, 40%, 0.5); }",
    ".e { color: red; background: oklch(0.62 0.25 29); border-color: color-mix(in srgb, white 50%, black); }",
  ].join("\n");
  const hits = findHardcodedColors(badColors, "bad.css");
  for (const expected of ["#2563eb", "#fff", "rgba(", "rgb(", "hsla(", "oklch(", "color-mix(", "命名色 red"]) {
    assert.ok(hits.some((h) => h.includes(expected)), `未检出 ${expected}，实际: ${hits.join("; ")}`);
  }
});

test("门禁扫描器负向单元测试：拦截跨作用域泄露、跨选择器穿透、嵌套未定义回退与块末无分号循环", () => {
  const scopeMaps = {
    rootDefs: new Map([["--primary", { value: "#2563eb", propOffset: 0, valueOffset: 0 }]]),
    storefrontDefs: new Map([["--sf-brand", { value: "#ff5000", propOffset: 0, valueOffset: 0 }]]),
  };

  // F3a：非商城 CSS 禁止引用 --sf-*；商城 CSS 允许引用 --sf-*
  const crossScopeCss = ".topbar { border-bottom: 1px solid var(--sf-brand); }";
  const platformHits = findScopedUndefinedVarRefs(crossScopeCss, "styles/01-shell-auth-base.css", scopeMaps);
  assert.equal(platformHits.length, 1);
  assert.match(platformHits[0], /跨作用域非法引用商城变量 var\(--sf-brand\)/);
  assert.deepEqual(findScopedUndefinedVarRefs(crossScopeCss, "styles/storefront/01-base-header-hero.css", scopeMaps), []);

  // F3b：00-design-tokens.css 中 :root 禁止引用商城作用域 --sf-*
  const rootLeak = validateTokenScopes(
    ":root { --primary: var(--sf-brand); }\n.sf-root, .sf-standalone-auth, .sf-floating-market-bar, .sf-modal-backdrop { --sf-brand: #ff5000; }",
  );
  assert.ok(rootLeak.errors.some((e) => e.includes("跨作用域非法引用") && e.includes("--sf-brand")));

  // F4b：同文件跨无关选择器穿透局部自定义属性必须拦截；同块内允许使用
  const crossSelHits = findScopedUndefinedVarRefs(
    ".scope-a { --local-only-color: var(--primary); color: var(--local-only-color); }\n.scope-b { color: var(--local-only-color); }",
    "styles/02-governance-suppliers.css",
    scopeMaps,
  );
  assert.equal(crossSelHits.length, 1);
  assert.match(crossSelHits[0], /未定义设计变量 var\(--local-only-color\)/);

  // F4a：嵌套 var(--outer, var(--inner)) 内层无 fallback 且未定义必须拦截；内层已定义则放行
  const nestedHits = findScopedUndefinedVarRefs(
    ".ok { border-color: var(--optional, var(--primary)); }\n.bad { color: var(--non-existent-outer, var(--non-existent-inner)); }\n.deep { background: var(--a, var(--b, var(--c-missing))); }",
    "styles/02-governance-suppliers.css",
    scopeMaps,
  );
  assert.equal(nestedHits.length, 2);
  assert.match(nestedHits[0], /--non-existent-inner/);
  assert.match(nestedHits[1], /--c-missing/);

  // F4c：00-design-tokens.css 块末省略分号的循环依赖与同块重复定义必须拦截
  const cycleRes = validateTokenScopes(
    ":root { --primary: #2563eb; --primary: #1d4ed8 }\n.sf-root, .sf-standalone-auth, .sf-floating-market-bar, .sf-modal-backdrop { --sf-shadow-modal: var(--sf-shadow-hover); --sf-shadow-hover: var(--sf-shadow-modal) }",
  );
  assert.ok(cycleRes.errors.some((e) => e.includes("重复定义变量 --primary")));
  assert.ok(cycleRes.errors.some((e) => e.includes("设计变量循环依赖") && e.includes("--sf-shadow-modal")));

  // 附加：局部规则块内循环依赖与商城文件内 :root 引用 --sf-* 必须拦截
  const localLoopHits = findScopedUndefinedVarRefs(
    ".local-loop { --a: var(--b); --b: var(--a); color: var(--a); }",
    "styles/02-governance-suppliers.css",
    scopeMaps,
  );
  assert.ok(localLoopHits.some((e) => e.includes("设计变量循环依赖") && e.includes("--a -> --b -> --a")));

  const sfRootHits = findScopedUndefinedVarRefs(
    ":root { --bad-global: var(--sf-brand); }",
    "styles/storefront/01-base-header-hero.css",
    scopeMaps,
  );
  assert.equal(sfRootHits.length, 1);
  assert.match(sfRootHits[0], /跨作用域非法引用商城变量 var\(--sf-brand\)/);
});
