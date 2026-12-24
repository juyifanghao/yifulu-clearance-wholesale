#!/usr/bin/env node
/**
 * 将已安装的 tdesign-miniprogram 预编译组件目录同步到 WeChat Mini-Program 标准 miniprogram_npm/ 目录。
 * 这样无论是微信开发者工具直接打开、还是命令行 wcc.exe / wcsc.exe 校验，都能零手工点击「构建 npm」直接编译。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const src = path.join(root, "node_modules", "tdesign-miniprogram", "miniprogram_dist");
const dst = path.join(root, "miniprogram_npm", "tdesign-miniprogram");

if (!fs.existsSync(src)) {
  console.error("Missing tdesign-miniprogram. Run `npm install` in clients/mini-program first.");
  process.exit(1);
}

fs.rmSync(dst, { recursive: true, force: true });
fs.mkdirSync(path.dirname(dst), { recursive: true });
fs.cpSync(src, dst, { recursive: true });

const nested = path.join(dst, "miniprogram_npm");
if (fs.existsSync(nested)) {
  fs.rmSync(nested, { recursive: true, force: true });
}

console.log("Built miniprogram_npm/tdesign-miniprogram from", src);
