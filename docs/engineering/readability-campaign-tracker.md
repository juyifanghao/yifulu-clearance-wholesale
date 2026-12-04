# 可读性治理台账与基线追踪（Wave 0 ～ Wave 4）

> **更新日期**：2026-12-04｜**当前代码基准**：`origin/main@333f0846`（PR #212 / #213 / #214 / #215 已合入）｜**Wave 0 初始基准**：`main@fdad7b16`（207 项）
>
> **状态声明**：本文档与 `tools/readability-ratchet.json` 为本仓唯一可读性治理台账；所有实测数值均由 `python tools/check_readability_ratchet.py` 在对应基准提交上实测采集，未验证项均明确标注，不替代独立复审与 CI 门禁。
>
> **关联权威文档**：[自动化防回归规则（GUARD-21 ～ GUARD-26）](../arch-governance/06-guardrails.md) · [编码、分层对象与接口契约规范](coding-and-api-conventions.md) · [AGENTS.md](../../AGENTS.md)

---

## 1. 上游来源、统一接口与执行接点

### 1.1 三件工具与统一接口契约

| 组件 | 上游分支 | 上游源 SHA | 核心文件 | 接口 / 职责 |
|---|---|---|---|---|
| 前端与小程序采集器 | `feat/readability-frontend-metrics` | `8306c48e11dc93a82ffd968bc9ac06d68d9d5b95` | `tools/readability_frontend.py`、`clients/admin-web/scripts/collect-readability.mjs`、`verification/js/fe-readability-metrics.test.mjs`、`verification/python/test_readability_frontend.py` | 暴露 `collect(root: Path) -> dict[str, dict[str, int]]`，产出 `frontend_file_lines`、`frontend_component_use_state`、`mini_app_wxss_lines` |
| Java AST 采集器 | `feat/readability-java-recovered` | `816338de75e4512a155343b9b36c7328b9853e43` | `tools/readability_java.py`、`tools/readability/JavaReadabilityAudit.java`、`verification/python/test_readability_java.py` | 暴露 `collect(root: Path) -> dict[str, dict[str, int]]`，基于 JDK 17 `com.sun.source` AST 产出 `java_method_lines`、`java_control_depth`、`java_business_map`、`java_magic_string` |
| 统一棘轮引擎 | `feat/readability-ratchet-engine` | `2ac7a2bf2b9ba22cc4bfb1b0bd236bb1d796e4ed` | `tools/check_readability_ratchet.py`、`verification/python/test_readability_ratchet.py` | 懒加载双采集器，统一 canonical 阈值、基线持久化（`tools/readability-ratchet.json`）、可信基线防扩线、`--shrink` 单调收紧与 Wave 4 `--strict` 零债模式 |

### 1.2 CI 与本地入口、依赖顺序与防绕过约束

| 执行入口 | 实际调用位置 | 依赖顺序 | 防绕过与 fail-closed 保证 |
|---|---|---|---|
| **GitHub Actions `Quality Gate`** | `.github/workflows/quality-gate.yml`（步骤 `Verify readability ratchet gate`，紧随 `Verify Python collaboration and automation tests` 之后） | `Set up Java 17` + `Set up Node.js`（22）+ `Set up Python`（3.11）+ `pip install -r tools/requirements.txt` + `python tools/build_console.py`（确保 `clients/admin-web/node_modules/typescript` 已安装）→ `test:fe-all`（含 `fe-readability-metrics.test.mjs`）→ `unittest discover`（含全部 3 套可读性 Python 单测）→ `Verify readability ratchet gate` | `pull_request` 显式 fail-closed 拉取 `github.event.pull_request.base.sha`（`push` 到 `main` 拉取非全零 `github.event.before`）并传入 `--base-ref "$BASE_SHA" --allow-initial-baseline`：基线入库后 `trusted` 非空，强制 `compare_baseline_monotonicity` + `intersect_min_baselines`，**严禁同 PR 新增豁免键或抬高上限**；首次落地时强制 `compare_initial_baseline_exact`（零虚高、零幽灵键、禁止触碰文件豁免）。任一采集失败均退出非零，绝不当零 |
| **GitHub Actions `PR Governance`** | `.github/workflows/pr-governance.yml`（步骤 `Run pure-Python governance, collaboration, and ratchet-engine tests`） | 仅需 Python 3.11 + Git（无 Node/Java 依赖） | 运行纯 Python 协作/治理及 `test_readability_ratchet.py`；将 `tools/readability-ratchet.json` 登记为共享热点文件（`tools/git_policy.py`）并由 `.github/CODEOWNERS` 保护 |
| **本地一键预检** | `tools/pre_pr_check.py`（步骤 `readability-ratchet`） | 若改动涉及 Java / 前端 / 小程序 / `tools/` 且新工作树缺少 `clients/admin-web/node_modules`，先执行 `fe-install`（`npm --prefix clients/admin-web ci`），再执行 `python-tests` 与 `readability-ratchet`（传 `--base-ref <base> --allow-initial-baseline`） | 与 CI 镜像一致，在推送前本地阻断新违规与基线膨胀 |
| **前端单测聚合** | `clients/admin-web/package.json`（`test:readability-metrics` 已并入 `test:fe-all`） | 依赖 `clients/admin-web/node_modules` | 锁定 `countLines`、`memo(forwardRef)`、同名局部组件消歧与依赖缺失非零退出 |

---

## 2. 真实基线总览与演进对照（7 项计数分 6 组）

> Wave 0 初始基线（#212，`main@90e719ef`）：**207 项**。
> 当前实测基准（`origin/main@333f0846`，#213 / #214 / #215 合入后）：**189 项**。
> 复核命令：`python tools/check_readability_ratchet.py --base-ref origin/main --allow-initial-baseline` → **PASS（0 违规、0 漂移、0 可收紧项）**；6 组 fail-closed 实测反例（注入魔法字符串、同 PR 扩线加键、篡改阈值、Java 语法错误、TS 语法错误、缺失 `typescript` 依赖）全部退出非零阻断。

| 组号 | 指标组（6 组） | 指标键（7 项） | 阈值 | Wave 0 基线(#212) | 当前扫描对象数(`333f0846`) | 当前超阈值 / 基线项数 | 变化 | 对应 GUARD |
|---|---|---|---|---:|---:|---:|---:|---|
| 1 | `frontend_file_lines` | `frontend_file_lines` | `<= 450` 行 | 79 | 223 文件 | **78** | -1 (#214) | `GUARD-22` |
| 2 | `frontend_component_use_state` | `frontend_component_use_state` | `<= 8` 个 | 37 | 124 组件 | **37** | 0 | `GUARD-23` |
| 3 | `mini_app_wxss_lines` | `mini_app_wxss_lines` | `<= 400` 行 | 1 | 1 文件 | **0** | -1 (#214) | `GUARD-22` |
| 4 | `java_method_complexity`（组计 5246 / **55**） | `java_method_lines` | `<= 65` 行 | 48 | 2623 方法/构造器 | **48** | 0 | `GUARD-24` |
| 4 | `java_method_complexity`（同组） | `java_control_depth` | `<= 4` 层 | 7 | 2623 方法/构造器 | **7** | 0 | `GUARD-24` |
| 5 | `java_business_map` | `java_business_map` | `<= 0` 处 | 19 | 258 文件 | **19** | 0 | `GUARD-25` |
| 6 | `java_magic_string` | `java_magic_string` | `<= 0` 处 | 16 | 206 文件 | **0** | -16 (#213) | `GUARD-26` |
| **合计** | **6 组** | **7 项** | — | **207** | 223 前端文件 / 124 组件 / 2623 Java 方法 | **189** | **-18** | `GUARD-21`～`GUARD-26` |

---

## 3. 扫描范围、排除清单、实际覆盖限制与人工边界

### 3.1 前端与小程序（`readability_frontend.py` + `collect-readability.mjs`）

- **扫描范围**：
  - `frontend_file_lines`：`clients/**` 下扩展名为 `.ts`、`.tsx`、`.js`、`.jsx`、`.css`、`.wxss`、`.wxml`、`.wxs`、`.scss`、`.less` 的手写源文件（含 `clients/mini-program/app.wxss`）。
  - `frontend_component_use_state`：上述范围内的非 `.d.ts` `.ts/.tsx/.js/.jsx` 文件中由 TypeScript AST 识别的 React 函数组件（按 `<repo-rel-posix>#<ComponentName>` 独立键计数）。
  - `mini_app_wxss_lines`：`clients/mini-program/**` 中文件名为 `app.wxss` 的样式文件（当前即 `clients/mini-program/app.wxss`）。
- **排除目录与文件**：
  - 排除目录名：`generated`、`node_modules`、`dist`、`build`、`coverage`、`.vite`、`.cache`、`.turbo`、`.git`、`miniprogram_npm`。
  - 非源码文件（`.json`、`.md` 等）与 `.mjs` 门禁/采集脚本（如 `clients/admin-web/scripts/*.mjs`）不计入 `frontend_file_lines`。
  - `use*` 自定义 Hook 不作为 React 组件计入 `frontend_component_use_state`。
- **实际覆盖限制与运行依赖**：
  - 强依赖 Node.js 22 及已安装的 `clients/admin-web/node_modules/typescript`（新工作树须先执行 `npm --prefix clients/admin-web ci`；缺失时明确报错退出非零）。
  - `mini_app_wxss_lines`（`<= 400`）仅专项约束 `app.wxss`；其余页面级 `*.wxss`（当前实测最大为 `pages/account/index.wxss` 58 行）归入 `frontend_file_lines <= 450` 约束，且 `app.wxss` 在两个指标中同时出现（收紧以更严的 `400` 为准）。
  - 组件拆分若只是机械把 `useState` 挪入超大无内聚自定义 Hook，静态计数虽下降但可读性未改善，须由代码评审把关。

### 3.2 Java 后端（`readability_java.py` + `JavaReadabilityAudit.java`）

- **扫描范围**：
  - `java_method_lines` & `java_control_depth`：`market-*/src/main/java/**/*.java`（当前共 315 个生产源文件，2475 个带方法体方法与构造器；不含 `src/test/java`、`verification/java`、`tools/` 与 Flyway 迁移脚本 `market-app/src/main/flyway`）。
  - `java_business_map`：`market-domain`、`market-case`、`market-api`、`market-trigger` 四个业务与边界模块（共 252 个文件；不覆盖 `market-infrastructure`、`market-app`、`market-types`）。
  - `java_magic_string`：`market-domain`、`market-case` 两个核心业务模块（共 200 个文件；不覆盖 `market-api`、`market-trigger`、`market-infrastructure`、`market-app`、`market-types`）。
- **代码内显式命名排除项（已评审基础设施与兼容边界）**：
  - `java_business_map` 整文件豁免（4 个）：
    - `market-domain/.../shared/adapter/port/DiagnosticLogPort.java`（无框架结构化观测端口）
    - `market-trigger/.../HttpEnvelope.java`、`ResponseShape.java`、`HistoricalSnapshot.java`（HTTP 通用投影与历史快照过滤基础设施）
  - `java_business_map` 方法级豁免（4 处）：
    - `ApiRouter.{logRejection,requestFields}`（构造观测日志字段）
    - `RecordLegacyStocktake.fingerprintFields`、`ScalarRequests.fingerprintFields`、`InvoiceCases.redFlushFingerprint`（历史命令幂等指纹兼容：仅写入非空可选扩展字段，严禁硬改固定 `record` 破坏哈希兼容）
  - `java_magic_string` 协议/非业务豁免：
    - 外部协议访问器/变量（`tradeState`、`currency`、`providerStatus`、`refundFact.status()`）、外部 HTTP 状态码字面量（`*_HTTP_NNN`）、ISO-4217 货币/标准 HTTP 方法/加密与格式常量（`CNY`、`GET`、`POST`、`SHA_256`、`JSON` 等）以及显式操作确认短语（`DELETE`、`CONFIRM`）。
- **实际覆盖限制（无 Maven classpath 的纯语法 `JavacTask.parse()`）与人工边界**：
  - `java_business_map` 仅识别显式参数化的 `Map<String, Object>` / `Map<String, ?>` 声明（含 `var x = new LinkedHashMap<String, Object>()`）；**不推断**裸原生 `Map`、无显式类型声明的 `Map.of(...)` 与自定义实现 `Map` 的子类。
  - `java_magic_string` 仅识别 `equals`/`equalsIgnoreCase`/`Objects.equals` 中的直接大写字面量（`^[A-Z][A-Z0-9_]{1,}$`）；**不覆盖** `switch` 分支、`Set.of(...).contains(...)`、常量别名引用、小写或混合大小写业务字符串；若将外部协议状态复制到普通局部名（如 `outcome`）则会被保守计入。
  - **人工保留边界**：`DashboardQueryService.java`（当前 `java_business_map = 5`）中的 `dashboard(...)` 返回有序 `Map<String, Object>` 系按细粒度权限动态裁剪指标键的已评审架构例外（见 `coding-and-api-conventions.md` §2.6），后续拆分时严禁破坏“未授权键物理缺席”契约；同理，`RecordJsonCodec`、`LocalServer` 与 `RuntimeWiring` 的长方法重构须以不引入隐式反射/装配行为变化为前提。

---

## 4. 各项指标 Top 10 热点实测清单

### 4.1 `frontend_file_lines`（阈值 `<= 450`，当前 78 项，列 Top 10）

| 排名 | 目标文件 | 当前行数 | 超出阈值 |
|---:|---|---:|---:|
| 1 | `clients/admin-web/src/pages/storefront/BuyerCenterView.tsx` | 2361 | +1911 |
| 2 | `clients/admin-web/src/pages/merchant/merchantApi.ts` | 1909 | +1459 |
| 3 | `clients/admin-web/src/pages/storefront/CheckoutModal.tsx` | 1797 | +1347 |
| 4 | `clients/admin-web/src/pages/storefront/ProductDetailModal.tsx` | 1756 | +1306 |
| 5 | `clients/admin-web/src/services/api.ts` | 1743 | +1293 |
| 6 | `clients/mini-program/pages/checkout/index.js` | 1445 | +995 |
| 7 | `clients/admin-web/src/pages/merchant/InquiriesPage.tsx` | 1441 | +991 |
| 8 | `clients/admin-web/src/pages/merchant/SuppliersPage.tsx` | 1406 | +956 |
| 9 | `clients/admin-web/src/pages/merchant/offers/WholesaleCreateDrawer.tsx` | 1392 | +942 |
| 10 | `clients/admin-web/src/pages/SupplierPortalPage.tsx` | 1340 | +890 |

### 4.2 `frontend_component_use_state`（阈值 `<= 8`，共 37 项，列 Top 10）

| 排名 | 目标组件 | 当前 `useState` 数 | 超出阈值 |
|---:|---|---:|---:|
| 1 | `clients/admin-web/src/pages/storefront/BuyerCenterView.tsx#BuyerCenterView` | 48 | +40 |
| 2 | `clients/admin-web/src/pages/storefront/StorefrontApp.tsx#StorefrontApp` | 36 | +28 |
| 3 | `clients/admin-web/src/pages/merchant/offers/WholesaleCreateDrawer.tsx#WholesaleCreateDrawer` | 30 | +22 |
| 4 | `clients/admin-web/src/pages/management/PermissionsPage.tsx#PermissionsPage` | 29 | +21 |
| 5 | `clients/admin-web/src/pages/SupplierPortalPage.tsx#SupplierPortalPage` | 28 | +20 |
| 6 | `clients/admin-web/src/pages/merchant/clearance/ClearanceCreateDrawer.tsx#ClearanceCreateDrawer` | 28 | +20 |
| 7 | `clients/admin-web/src/pages/merchant/SuppliersPage.tsx#SuppliersPage` | 26 | +18 |
| 8 | `clients/admin-web/src/pages/storefront/CheckoutModal.tsx#CheckoutModal` | 26 | +18 |
| 9 | `clients/admin-web/src/pages/merchant/OffersPage.tsx#OffersPage` | 24 | +16 |
| 10 | `clients/admin-web/src/pages/merchant/ShippingPage.tsx#ShippingPage` | 23 | +15 |

### 4.3 `mini_app_wxss_lines`（阈值 `<= 400`，当前 **0 项**）

- PR `#214`（`1c885b41`）已将 `clients/mini-program/app.wxss` 从 2019 行拆至 6 行（引入 `styles/01..05-*.wxss`，210~323 行）并下沉 9 页专属 `index.wxss`（全量最大 `pages/detail/index.wxss` 351 行，均 `<= 400`），静态指标已归零；已完成静态层叠守恒核查（261 = 179 全局 + 82 下沉，0 逆序、0 跨页误匹配）及微信开发者工具真模拟器 7 页前后同尺寸截图对比（6 页逐字节 0.0000% 差异，`detail` 仅规格行折行修复 0.6691% 差异，SKU 切换交互通过）。

### 4.4 `java_method_lines`（阈值 `<= 65`，共 48 项，列 Top 10）

| 排名 | 目标方法 | 当前行数 | 超出阈值 |
|---:|---|---:|---:|
| 1 | `market-case/.../CommandReceiptQueryService.java#CommandReceiptQueryService.buildRegistry()` | 198 | +133 |
| 2 | `market-app/.../LocalServer.java#LocalServer.main(String[])` | 166 | +101 |
| 3 | `market-app/.../RuntimeWiring.java#RuntimeWiring.<init>(Map<String,String>,DataSource,WechatShippingPort,DiagnosticLogPort)` | 158 | +93 |
| 4 | `market-infrastructure/.../RecordJsonCodec.java#RecordJsonCodec.convertType(Object,Type,boolean)` | 134 | +69 |
| 5 | `market-case/.../ReconciliationCases.java#ReconciliationCases.computeLedgerReconciliation(ReadRepository,ScalarRequests.Reconcile,String,Instant,Instant,boolean,String,String)` | 118 | +53 |
| 6 | `market-case/.../CheckoutCases.java#CheckoutCases.preview(Actor,String,Commands.Preview)` | 104 | +39 |
| 7 | `market-infrastructure/.../RestoreIntegrityVerifier.java#RestoreIntegrityVerifier.verify(String,String,String,Path,Map<String,String>)` | 104 | +39 |
| 8 | `market-case/.../LegacyStockReview.java#LegacyStockReview.count(ReadRepository,InventoryItem,int,Manifest,com.yifulu.market.types.Codec)` | 102 | +37 |
| 9 | `market-infrastructure/.../JdbcKeyRotation.java#JdbcKeyRotation.reencryptSensitiveAggregates(int)` | 100 | +35 |
| 10 | `market-case/.../ReadAccessPolicy.java#ReadAccessPolicy.buildMatrix()` | 99 | +34 |

### 4.5 `java_control_depth`（阈值 `<= 4`，全量 7 项）

| 排名 | 目标方法 | 当前嵌套层数 | 超出阈值 |
|---:|---|---:|---:|
| 1 | `market-infrastructure/.../JdbcKeyRotation.java#JdbcKeyRotation.reencryptSensitiveAggregates(int)` | 7 | +3 |
| 2 | `market-infrastructure/.../RestoreIntegrityVerifier.java#RestoreIntegrityVerifier.verify(String,String,String,Path,Map<String,String>)` | 6 | +2 |
| 3 | `market-app/.../spring/MarketFlywayMigrator.java#MarketFlywayMigrator.listPrimaryKeyColumnsLowerCase(Connection,String)` | 5 | +1 |
| 4 | `market-case/.../LegacyStockReview.java#LegacyStockReview.loadMerchantHistory(ReadRepository,String,Map<String,HistoricalGrants>)` | 5 | +1 |
| 5 | `market-case/.../ReliabilityJobs.java#ReliabilityJobs.expireUnderLease()` | 5 | +1 |
| 6 | `market-infrastructure/.../CatalogProjectionRebuild.java#CatalogProjectionRebuild.compare(boolean)` | 5 | +1 |
| 7 | `market-infrastructure/.../JdbcQueries.java#JdbcQueries.queryNewestPage(Class<T>,Query)` | 5 | +1 |

### 4.6 `java_business_map`（阈值 `<= 0`，共 19 项，列 Top 10）

| 排名 | 目标文件 | 当前处数 | 备注 |
|---:|---|---:|---|
| 1 | `market-case/.../CatalogDetailHydrator.java` | 15 | 读投影聚合拼装，优先转强类型投影模型 |
| 2 | `market-case/.../SupplierReconciliationQueryService.java` | 9 | 代发对账报表读投影 |
| 3 | `market-case/.../CartViewProjector.java` | 8 | 进货车读视图投影（已由 11 降至 8） |
| 4 | `market-case/.../QueryFacade.java` | 8 | 查询门面过渡 Map |
| 5 | `market-case/.../ResourceListEnricher.java` | 7 | 列表批量补齐器 |
| 6 | `market-case/.../CatalogQueryService.java` | 4 | 目录读模型投影 |
| 7 | `market-case/.../DashboardQueryService.java` | 4 | `dashboard(...)` 返回体受权限裁剪边界保护（已由 5 降至 4） |
| 8 | `market-case/.../PickupHandoverFlow.java` | 4 | 自提核销链路 |
| 9 | `market-case/.../CommandReceiptQueryService.java` | 3 | 回执查询视图 |
| 10 | `market-case/.../IdentityQueryService.java` | 3 | 身份/权限查询视图 |

### 4.7 `java_magic_string`（阈值 `<= 0`，当前 **0 项**）

- PR `#213`（`c4781d2d`）已将 AST 扫描检出的全部 16 个文件清零（以 `RefundSourcePool`、`LegacyUnitDisposition`、`LegacyOriginalUnitDisposition`、`AfterSalesActorRole`、`RoleScopeType`、`PaymentChannel::isCaseSensitiveTradeNo`、`PermissionCatalog.ROLE_ADMIN`、`MarketScene`、`SellerType`、`SchedulerLease.isIdle()`、`ErrorCode.isPersistenceContention()`、`SimulatedPaymentOutcome` 等受控类型替代，非扩大白名单）。
- Wave 1 人工盲区核查补漏：进一步消除静态扫描器未覆盖的 `.contains`/`Set.of`/`role()` 裸角色字符串（`PermissionCatalog.ROLE_*`、`RoleScopeType`、`SupplierState.ACTIVE`、`AccountLifecycleState.ACTIVE`）、`InvoiceDocumentBindings` 裸回执命令名（`CommandId.INVOICE_*`）以及 `market-trigger` 中 `ApiRateLimiters` 裸错误码字面量（`CommonErrorCode`/`FulfillmentErrorCode`）；`CommandReceiptQueryService` 5 处裸常量交 Wave 2 B3 一并清理；外部协议字段（微信 V3 `tradeState`/`refundFact.status`/`CNY`/`WECHAT_HTTP_404`、承运商编码、MIME 类型、HTTP 方法与路由、历史持久化目标类型与确认短语）经审保留不机械枚举化。

---

## 5. 波次执行进度、外部占用暂缓清单与架构例外登记

### 5.1 波次执行状态（持续滚动更新）

| 波次 | 目标焦点 | 当前状态 | 关键证据与说明 |
|---|---|---|---|
| **Wave 0** | 可读性采集器、棘轮引擎、CI/预检接入与初始基线 | **已完成（已合并 #212）** | `90e719ef`，207 项初始基线，PR Governance & Quality Gate 全绿 |
| **Wave 1** | Java 魔法字符串清零 + 盲区补漏 + 棘轮 fail-closed 验证 + 小程序 `app.wxss` 模块化 | **本 PR 合入后闭环** | `#213` (`c4781d2d`, 16→0)、`#214` (`1c885b41`, `app.wxss` 2019→6L，已完成静态层叠核查 + 微信真模拟器 7 页前后截图对比 6 页零差异/1 页吻合修复) 已合入；6 组 fail-closed 反例全过；盲区常量收口随本 PR 提交 |
| **Wave 2（后端）** | `java_business_map` 强类型读模型治理（避让外部占用 5 文件） | **进行中** | 按 B1 (`CartViewProjector` + `DashboardQueryService`) → B2a (`ResponseShape` 支持 Record) → B2b (`SupplierReconciliationQueryService`) → B3 (`IdentityQueryService` + `CommandReceiptQueryService`) → B4 (`ReadContracts`/`SpecialRouteDispatcher`/`Settings`/`SupplierCases`/`PickupHandoverFlow`) 推进 |
| **Wave 2（前端/小程序）** | 管理端/商城 9 大热点拆分 + 竞态/重提独立修复 + 小程序 `checkout/index.js` | **进行中** | 按 `W2C-01` (`merchantApi`) → `W2C-10a` (资金/会话缺陷独立修复) → 其余组件拆分推进；小程序推进 `pages/checkout/index.js` 治理 |
| **Wave 3** | 剩余 `java_control_depth`（7→0）与高风险 `java_method_lines` | **进行中** | 按 交易结算(`CheckoutCases`) → 对账(`ReconciliationCases`) → 退款售后 → 库存履约 → 权限 → 可靠性租约 → 持久化恢复 → 密钥轮换 推进 |
| **Wave 4** | 全仓重采集、基线 `--shrink`、`--strict` 评估与终期交付报告 | **待 Wave 2/3 收口后执行** | 收紧时保留外部占用文件条目原值不冲突，对保留例外逐项给出架构理由 |

### 5.2 外部会话占用暂缓清单（本轮全程避让，不修改、不覆盖）

以下文件在并行非治理工作树中存在用户未提交本地修改，经确认全程避让并在 Wave 4 保持对应棘轮基线条目原值不动：

| 外部工作树 | 暂缓文件（禁止触碰） | 当前棘轮占比 |
|---|---|---|
| `refactor-wave2-catalog-detail-typed-views` | `CatalogDetailHydrator.java`、`CatalogQueryService.java`、`ResourceListEnricher.java`、`ClearanceLot.java`、`WholesaleOffer.java` | `java_business_map`: 5 文件（30 处）；`java_method_lines`: 2 方法（`CatalogDetailHydrator.hydrateSiblingSkus` 69L、`ResourceListEnricher.enrichListings` 73L） |
| `refactor-wave2-storefront-api-buyer-split` | `clients/admin-web/src/pages/storefront/BuyerCenterModals.tsx`、`clients/admin-web/src/pages/storefront/storefrontApi.ts`、`verification/js/fe-api-boundary.test.mjs`（以及未追踪新文件名 `TrackingDetailModal.tsx`、`storefrontBuyerReads.ts`、`storefrontCatalogCache.ts`） | `frontend_file_lines`: 2 文件（`BuyerCenterModals.tsx` 459L、`storefrontApi.ts` 712L）；`frontend_component_use_state`: 1 组件（`InvoiceRequestModal` 12） |

### 5.3 已评审保留例外与 Wave 4 待终审例外候选

- **已评审保留例外（严禁机械清零破坏契约）**：
  1. `DashboardQueryService.dashboard`（及 `QueryFacade.dashboard` 透传）：按细粒度权限动态裁剪指标键，未授权键必须物理缺席而非置 `null`。
  2. `RecordLegacyStocktake.fingerprintFields`、`ScalarRequests.fingerprintFields`、`InvoiceCases.redFlushFingerprint`、`WechatPaymentCases.resolveAbnormalRefund`：历史命令幂等哈希指纹输入仅写入非空可选扩展字段。
  3. `FulfillmentCases.attributeHistoricalRefund`（条件审计快照键值）与 `PublicRouteHandler.handleHealth`（HTTP 边界 `bankPayee` 条件缺席投影）。
  4. `DiagnosticLogPort`、`HttpEnvelope`、`ResponseShape`、`HistoricalSnapshot`、`ApiRouter.{logRejection,requestFields}`：结构化观测日志与通用 HTTP JSON 线缆投影基础设施。
- **Wave 3 / Wave 2 候选保留例外（待 Wave 4 汇总终审）**：
  - 后端方法长度候选：`ReadAccessPolicy.buildMatrix`（99L，权威权限矩阵表）、`SnapshotUpcasters.defaults`（74L，历史快照演进表）、`RuntimeWiring.<init>`（158L，唯一组合根）、`RecordJsonCodec.{convertType,Parser.value,write}`（反射/语法分发器）、`TrustedProxyResolver.parseIpv6Raw`（74L，RFC 解析）、`ApiRouter.handle`（71L，顶层请求分发器）。
  - 前端文件长度候选：纯字典/映射/图标/类型与已分片样式文件（`errorCatalog.ts`、`domainLabels.ts`、`StorefrontIcons.tsx`、`types.ts`、`storefrontTypes.ts`、`mock.ts`、`styles/**/*.css`）。

### 棘轮收紧操作规范（每个清理 PR 必执行）

1. 完成代码重构与业务测试后，在同分支运行：
   ```powershell
   python tools/check_readability_ratchet.py --shrink
   ```
2. 确认 `git diff -- tools/readability-ratchet.json` **仅包含上限下调或条目移除**，并随代码改动一并提交。
3. 提交前执行本地镜像校验（按基线对比防扩线）：
   ```powershell
   python tools/check_readability_ratchet.py --base-ref origin/main --allow-initial-baseline
   python tools/pre_pr_check.py
   ```
