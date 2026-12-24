#!/usr/bin/env node
/**
 * 将已安装的 tdesign-miniprogram 运行时必需子集同步到 WeChat Mini-Program 标准 miniprogram_npm/ 目录。
 * 这样无论是微信开发者工具直接打开、还是命令行 wcc.exe / wcsc.exe 校验，都能零手工点击「构建 npm」直接编译。
 *
 * 仅白名单复制运行时实际依赖的 6 个目录，剔除 icon（已由离线矢量组件 /components/jf-icon/index 取代，
 * 避免引用 tdesign.gtimg.com 在线字体）、其余未使用组件、类型声明、sourcemap 与 IDE 缓存文件。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const src = process.env.TDESIGN_DIST_SRC
  ? path.resolve(process.env.TDESIGN_DIST_SRC)
  : path.join(root, "node_modules", "tdesign-miniprogram", "miniprogram_dist");
const dst = path.join(root, "miniprogram_npm", "tdesign-miniprogram");

const ALLOW_DIRS = [
  "common",
  "count-down",
  "mixins",
  "overlay",
  "popup",
  "swipe-cell",
];

const PATCH_ICON_JSON_FILES = [
  "count-down/count-down.json",
  "popup/popup.json",
  "swipe-cell/swipe-cell.json",
];

const PATCH_TSLIB_JS_FILES = [
  "count-down/count-down.js",
  "overlay/overlay.js",
  "popup/popup.js",
  "swipe-cell/swipe-cell.js",
];

const TSLIB_SHIM_SOURCE = `export function __decorate(decorators, target, key, desc) {
  var c = arguments.length;
  var r = c < 3 ? target : desc === null ? (desc = Object.getOwnPropertyDescriptor(target, key)) : desc;
  var d;
  if (typeof Reflect === "object" && typeof Reflect.decorate === "function") {
    r = Reflect.decorate(decorators, target, key, desc);
  } else {
    for (var i = decorators.length - 1; i >= 0; i--) {
      if ((d = decorators[i])) {
        r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
      }
    }
  }
  return c > 3 && r && Object.defineProperty(target, key, r), r;
}
`;

function shouldSkipDir(fromPath) {
  const rel = path.relative(src, fromPath).replace(/\\/g, "/");
  return rel === "common/shared/color-picker";
}

function shouldSkipFile(fileName) {
  return (
    fileName.endsWith(".d.ts") ||
    fileName.endsWith(".map") ||
    /^README/i.test(fileName) ||
    fileName === ".wechatide.ib.json"
  );
}

if (!fs.existsSync(src)) {
  console.error(
    "Missing tdesign-miniprogram dist at",
    src,
    "- run `npm install` in clients/mini-program or set TDESIGN_DIST_SRC.",
  );
  process.exit(1);
}

fs.rmSync(dst, { recursive: true, force: true });
fs.mkdirSync(dst, { recursive: true });

let fileCount = 0;
let totalBytes = 0;

function copyDirFiltered(fromDir, toDir) {
  fs.mkdirSync(toDir, { recursive: true });
  for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
    const fromPath = path.join(fromDir, entry.name);
    const toPath = path.join(toDir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "miniprogram_npm" || shouldSkipDir(fromPath)) continue;
      copyDirFiltered(fromPath, toPath);
    } else {
      if (shouldSkipFile(entry.name)) continue;
      fs.copyFileSync(fromPath, toPath);
      fileCount += 1;
      totalBytes += fs.statSync(toPath).size;
    }
  }
}

for (const dir of ALLOW_DIRS) {
  const fromDir = path.join(src, dir);
  if (!fs.existsSync(fromDir)) {
    console.error("Missing required tdesign-miniprogram directory:", fromDir);
    process.exit(1);
  }
  copyDirFiltered(fromDir, path.join(dst, dir));
}

for (const rel of PATCH_ICON_JSON_FILES) {
  const jsonPath = path.join(dst, rel);
  if (!fs.existsSync(jsonPath)) {
    console.error("Missing expected component JSON to patch:", jsonPath);
    process.exit(1);
  }
  const beforeSize = fs.statSync(jsonPath).size;
  const parsed = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  if (
    parsed &&
    parsed.usingComponents &&
    parsed.usingComponents["t-icon"] === "../icon/icon"
  ) {
    parsed.usingComponents["t-icon"] = "/components/jf-icon/index";
    fs.writeFileSync(jsonPath, JSON.stringify(parsed) + "\n", "utf8");
    totalBytes += fs.statSync(jsonPath).size - beforeSize;
  }
}

// tdesign-miniprogram 将 tslib 放在 devDependencies 中，未安装到运行环境；
// 为 4 个运行时组件内联标准 __decorate 垫片并改写裸导入，避免微信 WASubContext 报 module tslib.js is not defined。
const tslibPath = path.join(dst, "common", "tslib.js");
fs.writeFileSync(tslibPath, TSLIB_SHIM_SOURCE, "utf8");
fileCount += 1;
totalBytes += fs.statSync(tslibPath).size;

for (const rel of PATCH_TSLIB_JS_FILES) {
  const jsPath = path.join(dst, rel);
  if (!fs.existsSync(jsPath)) {
    console.error("Missing expected component JS to patch tslib:", jsPath);
    process.exit(1);
  }
  const beforeSize = fs.statSync(jsPath).size;
  const code = fs.readFileSync(jsPath, "utf8");
  const patched = code.replace(/from\s*["']tslib["']/g, 'from"../common/tslib"');
  if (patched === code) {
    console.warn("Expected tslib import not found in:", jsPath);
  } else {
    fs.writeFileSync(jsPath, patched, "utf8");
    totalBytes += fs.statSync(jsPath).size - beforeSize;
  }
}

console.log(
  `Built trimmed miniprogram_npm/tdesign-miniprogram (${ALLOW_DIRS.length} dirs, ${fileCount} files, ${totalBytes} bytes) from ${src}`,
);
