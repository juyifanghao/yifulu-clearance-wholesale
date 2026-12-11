> **⚠️ 历史快照 / 已被新版文档取代**：本文档记录早期手写 CSS 变量与旧视觉基线阶段的历史快照，内容已过时。最新 React 19 / Antd v6 / Tailwind v4 双宿主物理隔离（`StorefrontHost` 首屏 0 KB `antd`）与 15 页小程序统一架构请阅读权威新版：**[七模块 DDD 全景架构](01-ddd-7module-architecture.md)**。

# 阶段 4 三端设计变量体系、模块化前端架构与 W4 视觉零漂移基线

> 权威文档索引：[docs/README.md](../README.md) · 代码基准：`main@ee9ffd85` · 视觉基线说明：[verification/visual/README.md](../../verification/visual/README.md)

本文档定义当前主干（`main`）前端工程的单一权威规范，覆盖四角色 Web SPA（`clients/admin-web`）、原生微信小程序买家端（`clients/mini-program`）、统一三层设计变量体系、页面模块化拆分成果及 W4 112 张跨端视觉零漂移门禁。

---

## 1. 总体重构原则：视觉不变，内部结构治理

遵循总体规划已拍板决策：

- **保留既有商业视觉风格**：不引入 AntD，不迁移 Tailwind CSS，沿用平台蓝（`#2563eb`）、商家/供应商橙（`#ff5000`）与 PC 商城橙（`#ff5000`）三套视觉语言；
- **零像素漂移验收**：所有内部拆分与样式变量化均须通过 W4 无头 Chrome Playwright 112 张跨视口视觉基线逐像素比对（`totalDiffPixels = 0`）；
- **权威契约单向同步**：命令名与请求/响应类型从 `docs/api/openapi.json` / `command-registry.json` 自动生成至 `clients/*/generated/`，严禁手工编辑生成物；所有定价、阶梯价、混批门槛、库存预占与权限判断均以服务端返回为准。

---

## 2. 前端双端目录与四大 Web 工作空间

### 2.1 `clients/admin-web`（统一四角色 React + TypeScript + Vite SPA）

构建入口为 `python tools/build_console.py`（输出至非入库目录 `market-app/src/main/resources/static/console/`，构建前强制执行 `oxlint --deny-warnings`、财务域单测与 `tsc -b`）：

| 工作空间路由 | 面向角色 | 核心能力与近期架构拆分 |
|---|---|---|
| `/`（公开商城） | 免登录 / 已登录买家 | PC 1688 风格双板块导购、店铺主页、清仓议价、批发多规格矩阵、进货车与结算、买家中心与发票历史；核心模块拆分为 `pages/storefront/catalog/*`、`CartDrawer`、`BuyerAddressBookPanel` 及吸顶子页导航 |
| `/console/#merchant` | 商家主账号与动态 RBAC 员工 | 批发报价与阶梯价（`OffersPage` + `OffersDrawersHost`）、清仓批次（`ClearanceLotsPage` + `clearance/*`）、商品编辑（`ProductEditor`）、库存预警与调库（`InventoryPage` + `inventory/*`）、订单/发货/提货码核销（`OrdersPage`）、售后仲裁（`MerchantAfterSalesPage` + `after-sales/*`）、看板与店铺设置（`SettingsPage`） |
| `/console/#supplier` | 合作一件代发供应商 | 脱敏隔离原始售价与非本厂订单的代发派单、运单回填、电子面单与对账单导出 |
| `/console/#platform` | 平台管理员 / 审核 / 财务 / 客服 | 商家准入与商品复审、财务水单核验与退款双人复核、自营电子发票开具/红冲、动态角色权限治理、对账与运维看板 |

壳层入口 `App.tsx` 已收敛为瘦编排层（319 行），拆出 `AppAuthGate`、`AppWorkspaceHelpers`、`MerchantWorkspaceContent`、`PlatformWorkspaceContent`、`useWorkspaceDatasets` 及自有 UI 基元（`ui.tsx`、`primitives.tsx`、`Overlays.tsx`）。

### 2.2 `clients/mini-program`（独立原生微信小程序买家端）

- 共 **15 个页面**（5 个 tabBar + 10 个子页），零第三方构建框架，可直接导入微信开发者工具（详见 [clients/mini-program/README.md](../../clients/mini-program/README.md)）；
- 通过 `npm --prefix clients/admin-web run test:mp-checkjs` 执行 JSDoc / TypeScript 静态类型检查，并由 `tools/check_delivery.py` 强制禁止原始 UTC 时间戳字符串截断（统一走 `utils/format.js` 北京时间格式化助手）；
- 已提交的 `clients/mini-program/config.js` 由门禁 `C002` 锁死 `allowDevelopmentPassword === false` 与零内网地址/真实 AppID 泄漏。

---

## 3. 统一三层设计变量体系与 0 硬编码门禁

样式入口 `styles.css`、`merchant.css`、`storefront.css` 首行统一引入 `clients/admin-web/src/styles/00-design-tokens.css`：

1. **基础色板原语（Palette Tokens）**：集中定义灰阶、蓝系、橙系、语义状态色及透明叠加原语（`--palette-*`、`--alpha-*`）；
2. **语义变量（Semantic Tokens）**：统一文本、边框、表面背景、危险/警告/成功态语义映射，消除历史三套重复变量（如旧 `--navy`/`--supplier-ink`、`--line`/`--supplier-line`）；
3. **主题域变量（Theme Scopes）**：分别映射平台蓝、商家/供应商橙与商城品牌色，确保计算后 RGBA 像素与既有界面 100% 一致。

**自动化阻断门禁**：
- `node --test verification/js/fe-design-tokens-gate.test.mjs`：扫描全仓 CSS，**强制除 `00-design-tokens.css` 外硬编码色值数为 0**，并校验零跨作用域误引用、零悬空变量与零循环引用；
- `node verification/js/client-verification.cjs`（含递归扫描 `pages/storefront/**` 的 `C036` 门禁）：阻断内联事件与违反严格 CSP 的写法；
- `npm --prefix clients/admin-web run test:arch`：校验模块边界与导入方向（346 模块，0 违规）；
- `python tools/check_readability_ratchet.py`：锁定组件行数与 `useState` 数量上限，只许收缩（`--shrink`）、不许回涨。

---

## 4. W4 112 张跨端视觉零漂移基线

阶段 4 在融合前基于干净基线录制了覆盖 PC 商城、商家台、供应商门户、平台后台多视口（`1280x800` / `1440x900`）与多状态（有数据、空态、加载态、错误态、无权限态）的 **112 张黄金基线截图**（位于 `verification/visual/baselines/`）：

```powershell
# 1. 前端构建与全量静态/单元/架构门禁（653 项测试 + oxlint + tsc + mp-checkjs）
python tools/build_console.py --skip-install
npm --prefix clients/admin-web run test:fe-all
node --test verification/js/fe-design-tokens-gate.test.mjs

# 2. 视觉引擎单测与跨端像素零漂移回归（需要本地 Chromium/Playwright）
node --test verification/visual/png-diff.test.cjs verification/visual/time-alignment.test.cjs
node verification/visual/visual-baseline.cjs compare --port 18124 --data-dir runtime-data/visual-compare
```

主干合入基线实测结果：`total=112, passed=112, failed=0, effectiveZeroDiff=112, totalDiffPixels=0`（`headless Chrome` 证据等级）。任何非预期像素漂移均会触发阻断并输出差异图供人工核查。
