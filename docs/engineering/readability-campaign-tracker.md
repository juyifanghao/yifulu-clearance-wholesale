# 可读性治理台账与基线追踪（Wave 0 初始基线）

> **生成日期**：2026-12-03｜**代码基准**：`main@27bd6a06`（PR #191 合入后）+ Wave 0 三件采集/棘轮集成
>
> **状态声明**：本文档与 `tools/readability-ratchet.json` 为 Wave 0 集成候选基线与治理台账；工具层严格正反例验收归独立验收（V0），本文档登记本工作树实测数值，不替代独立验收结论。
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

## 2. 本轮真实初始基线总览（7 项计数分 6 组）

> 采集命令：`python tools/check_readability_ratchet.py --init`（工件：[tools/readability-ratchet.json](../../tools/readability-ratchet.json)，`schemaVersion = 1`）。
> 首次落地防虚高复核：`python tools/check_readability_ratchet.py --base-ref 27bd6a06 --allow-initial-baseline` → **PASS（0 违规、0 虚高、0 触碰文件豁免）**。

| 组号 | 指标组（6 组） | 指标键（7 项） | 阈值 | 扫描对象数 | 超阈值 / 基线项数 | 对应 GUARD |
|---|---|---|---|---:|---:|---|
| 1 | `frontend_file_lines` | `frontend_file_lines` | `<= 450` 行 | 207 文件 | **76** | `GUARD-22` |
| 2 | `frontend_component_use_state` | `frontend_component_use_state` | `<= 8` 个 | 122 组件 | **37** | `GUARD-23` |
| 3 | `mini_app_wxss_lines` | `mini_app_wxss_lines` | `<= 400` 行 | 1 文件 | **1** | `GUARD-22` |
| 4 | `java_method_complexity`（组计 4950 / **60**） | `java_method_lines` | `<= 65` 行 | 2475 方法/构造器 | **51** | `GUARD-24` |
| 4 | `java_method_complexity`（同组） | `java_control_depth` | `<= 4` 层 | 2475 方法/构造器 | **9** | `GUARD-24` |
| 5 | `java_business_map` | `java_business_map` | `<= 0` 处 | 252 文件 | **19** | `GUARD-25` |
| 6 | `java_magic_string` | `java_magic_string` | `<= 0` 处 | 200 文件 | **18** | `GUARD-26` |
| **合计** | **6 组** | **7 项** | — | 207 前端文件 / 122 组件 / 315 生产 Java 文件（2475 方法） | **211** | `GUARD-21`～`GUARD-26` |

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

### 4.1 `frontend_file_lines`（阈值 `<= 450`，共 76 项，列 Top 10）

| 排名 | 目标文件 | 当前行数 | 超出阈值 |
|---:|---|---:|---:|
| 1 | `clients/mini-program/app.wxss` | 2366 | +1916 |
| 2 | `clients/admin-web/src/pages/storefront/BuyerCenterView.tsx` | 2315 | +1865 |
| 3 | `clients/admin-web/src/pages/storefront/CheckoutModal.tsx` | 2298 | +1848 |
| 4 | `clients/admin-web/src/pages/merchant/merchantApi.ts` | 1922 | +1472 |
| 5 | `clients/admin-web/src/pages/merchant/offers/WholesaleCreateDrawer.tsx` | 1898 | +1448 |
| 6 | `clients/admin-web/src/services/api.ts` | 1770 | +1320 |
| 7 | `clients/admin-web/src/pages/storefront/ProductDetailModal.tsx` | 1756 | +1306 |
| 8 | `clients/admin-web/src/pages/merchant/InquiriesPage.tsx` | 1441 | +991 |
| 9 | `clients/admin-web/src/pages/merchant/SuppliersPage.tsx` | 1406 | +956 |
| 10 | `clients/admin-web/src/pages/SupplierPortalPage.tsx` | 1340 | +890 |

### 4.2 `frontend_component_use_state`（阈值 `<= 8`，共 37 项，列 Top 10）

| 排名 | 目标组件 | 当前 `useState` 数 | 超出阈值 |
|---:|---|---:|---:|
| 1 | `clients/admin-web/src/pages/storefront/BuyerCenterView.tsx#BuyerCenterView` | 48 | +40 |
| 2 | `clients/admin-web/src/pages/storefront/StorefrontApp.tsx#StorefrontApp` | 36 | +28 |
| 3 | `clients/admin-web/src/pages/storefront/CheckoutModal.tsx#CheckoutModal` | 32 | +24 |
| 4 | `clients/admin-web/src/pages/merchant/offers/WholesaleCreateDrawer.tsx#WholesaleCreateDrawer` | 30 | +22 |
| 5 | `clients/admin-web/src/pages/management/PermissionsPage.tsx#PermissionsPage` | 29 | +21 |
| 6 | `clients/admin-web/src/pages/SupplierPortalPage.tsx#SupplierPortalPage` | 28 | +20 |
| 7 | `clients/admin-web/src/pages/merchant/clearance/ClearanceCreateDrawer.tsx#ClearanceCreateDrawer` | 28 | +20 |
| 8 | `clients/admin-web/src/pages/merchant/SuppliersPage.tsx#SuppliersPage` | 26 | +18 |
| 9 | `clients/admin-web/src/pages/merchant/OffersPage.tsx#OffersPage` | 24 | +16 |
| 10 | `clients/admin-web/src/pages/merchant/ShippingPage.tsx#ShippingPage` | 23 | +15 |

### 4.3 `mini_app_wxss_lines`（阈值 `<= 400`，全量 1 项）

| 排名 | 目标文件 | 当前行数 | 超出阈值 |
|---:|---|---:|---:|
| 1 | `clients/mini-program/app.wxss` | 2366 | +1966 |

### 4.4 `java_method_lines`（阈值 `<= 65`，共 51 项，列 Top 10）

| 排名 | 目标方法 | 当前行数 | 超出阈值 |
|---:|---|---:|---:|
| 1 | `market-case/.../DashboardQueryService.java#DashboardQueryService.dashboard(Actor,String,String,String)` | 209 | +144 |
| 2 | `market-case/.../CommandReceiptQueryService.java#CommandReceiptQueryService.buildRegistry()` | 198 | +133 |
| 3 | `market-case/.../SupplierReconciliationQueryService.java#SupplierReconciliationQueryService.buildReport(Actor,String,String,Instant,Instant)` | 179 | +114 |
| 4 | `market-app/.../LocalServer.java#LocalServer.main(String[])` | 166 | +101 |
| 5 | `market-app/.../RuntimeWiring.java#RuntimeWiring.<init>(Map<String,String>,DataSource,WechatShippingPort,DiagnosticLogPort)` | 157 | +92 |
| 6 | `market-case/.../AfterSalesRefundFlow.java#AfterSalesRefundFlow.applyRefundFact(Repository,Actor,RefundOrder,long,String,String,Instant,String)` | 144 | +79 |
| 7 | `market-infrastructure/.../RecordJsonCodec.java#RecordJsonCodec.convertType(Object,Type,boolean)` | 131 | +66 |
| 8 | `market-case/.../ReconciliationCases.java#ReconciliationCases.computeLedgerReconciliation(ReadRepository,ScalarRequests.Reconcile,String,Instant,Instant,boolean,String,String)` | 116 | +51 |
| 9 | `market-case/.../InventoryCases.java#InventoryCases.inspectManifest(Repository,InventoryItem,RecordLegacyStocktake)` | 111 | +46 |
| 10 | `market-case/.../CheckoutCases.java#CheckoutCases.preview(Actor,String,Commands.Preview)` | 104 | +39 |

### 4.5 `java_control_depth`（阈值 `<= 4`，全量 9 项）

| 排名 | 目标方法 | 当前嵌套层数 | 超出阈值 |
|---:|---|---:|---:|
| 1 | `market-infrastructure/.../JdbcKeyRotation.java#JdbcKeyRotation.reencryptSensitiveAggregates(int)` | 7 | +3 |
| 2 | `market-infrastructure/.../RestoreIntegrityVerifier.java#RestoreIntegrityVerifier.verify(String,String,String,Path,Map<String,String>)` | 6 | +2 |
| 3 | `market-app/.../spring/MarketFlywayMigrator.java#MarketFlywayMigrator.listPrimaryKeyColumnsLowerCase(Connection,String)` | 5 | +1 |
| 4 | `market-case/.../AfterSalesRefundFlow.java#AfterSalesRefundFlow.applyRefundFact(Repository,Actor,RefundOrder,long,String,String,Instant,String)` | 5 | +1 |
| 5 | `market-case/.../DashboardQueryService.java#DashboardQueryService.dashboard(Actor,String,String,String)` | 5 | +1 |
| 6 | `market-case/.../LegacyStockReview.java#LegacyStockReview.loadMerchantHistory(ReadRepository,String,Map<String,HistoricalGrants>)` | 5 | +1 |
| 7 | `market-case/.../ReliabilityJobs.java#ReliabilityJobs.expire()` | 5 | +1 |
| 8 | `market-infrastructure/.../CatalogProjectionRebuild.java#CatalogProjectionRebuild.compare(boolean)` | 5 | +1 |
| 9 | `market-infrastructure/.../JdbcQueries.java#JdbcQueries.queryNewestPage(Class<T>,Query)` | 5 | +1 |

### 4.6 `java_business_map`（阈值 `<= 0`，共 19 项，列 Top 10）

| 排名 | 目标文件 | 当前处数 | 备注 |
|---:|---|---:|---|
| 1 | `market-case/.../CatalogDetailHydrator.java` | 15 | 读投影聚合拼装，优先转强类型投影模型 |
| 2 | `market-case/.../CartViewProjector.java` | 11 | 进货车读视图投影，优先转强类型投影模型 |
| 3 | `market-case/.../SupplierReconciliationQueryService.java` | 9 | 代发对账报表，与长方法拆解一并收口 |
| 4 | `market-case/.../QueryFacade.java` | 8 | 查询门面过渡 Map |
| 5 | `market-case/.../ResourceListEnricher.java` | 7 | 列表批量补齐器 |
| 6 | `market-case/.../DashboardQueryService.java` | 5 | `dashboard(...)` 返回体受权限裁剪边界保护，仅清理非契约内部 Map |
| 7 | `market-case/.../CatalogQueryService.java` | 4 | 目录读模型投影 |
| 8 | `market-case/.../PickupHandoverFlow.java` | 4 | 自提核销链路 |
| 9 | `market-case/.../CommandReceiptQueryService.java` | 3 | 回执查询视图 |
| 10 | `market-case/.../IdentityQueryService.java` | 3 | 身份/权限查询视图 |

### 4.7 `java_magic_string`（阈值 `<= 0`，共 18 项，列 Top 10）

| 排名 | 目标文件 | 当前处数 | 备注 |
|---:|---|---:|---|
| 1 | `market-case/.../InventoryCases.java` | 8 | 库存盘点/状态字面量，优先收敛为领域枚举 |
| 2 | `market-domain/.../aftersales/service/RefundTargetPolicy.java` | 4 | 退款目标策略，资金守恒高风险区 |
| 3 | `market-case/.../AccessPolicy.java` | 3 | 权限/角色比对 |
| 4 | `market-case/.../ReliabilityJobs.java` | 3 | 可靠性巡检任务 |
| 5 | `market-case/.../WechatPaymentCases.java` | 3 | 微信支付状态判断（需区分外部 wire 状态与内部枚举） |
| 6 | `market-case/.../AfterSalesRefundFlow.java` | 2 | 售后退款主链 |
| 7 | `market-case/.../CaseSupport.java` | 2 | 幂等写内核 |
| 8 | `market-case/.../CheckoutCases.java` | 2 | 结算主链 |
| 9 | `market-case/.../HistoricalRefundAllocation.java` | 2 | 历史退款分摊 |
| 10 | `market-case/.../PickupHandoverFlow.java` | 2 | 门店自提核销 |

---

## 5. 后续清理优先级与波次推进纪律

| 优先级 / 波次 | 目标焦点 | 建议策略与注意事项 |
|---|---|---|
| **P0（Wave 1）** | `java_magic_string`（18 项，优先 `InventoryCases` / `RefundTargetPolicy` / `AfterSalesRefundFlow` / `CheckoutCases`）+ 小程序 `app.wxss`（2366 → `<= 400`）+ `DashboardQueryService` / `SupplierReconciliationQueryService` 局部拆解 | 涉及资金/库存/权限的清理必先补反证单测；`app.wxss` 按页面下沉样式至各页面 `index.wxss`，避免破坏 WXML 样式层叠 |
| **P1（Wave 2）** | `java_business_map` 读投影大户（`CatalogDetailHydrator` / `CartViewProjector` / `QueryFacade` / `ResourceListEnricher`）+ 管理端巨型页面状态与文件拆分（`BuyerCenterView` / `CheckoutModal` / `StorefrontApp` / `WholesaleCreateDrawer` / `merchantApi` / `api.ts`） | 保持 HTTP JSON 响应契约 100% 兼容（跑 `verify.py`、`client-verification.cjs` 与 `test:fe-all`）；前端按领域子视图与 reducer/state-machine 拆解，避免假拆分 |
| **P2（Wave 3）** | 剩余 `java_control_depth`（9 项，含 `JdbcKeyRotation`、`RestoreIntegrityVerifier`、`AfterSalesRefundFlow`、`ReliabilityJobs`）+ 剩余 `java_method_lines` 与中等前端页面 | 持久化与密钥轮换链路改动须补充 MySQL IT / 恢复验证证据 |
| **收口（Wave 4）** | 基线归零与严格模式评估（`python tools/check_readability_ratchet.py --strict`） | 仅当存量基线收清（或经正式架构评审明确豁免边界）后切换 `--strict` 零债门禁 |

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
