> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../README.md)。

# 可读性治理台账与基线追踪（Wave 0 ～ Wave 4 终期闭环）

> **更新日期**：2026-12-04｜**Wave 0 初始基准**：`main@fdad7b16`（#212 落地于 `main@90e719ef`，207 项）｜**Wave 1 开工基准**：`main@1c885b41`（#213/#214 后，189 项）｜**Wave 4 前棘轮基线**：`main@5fa30ad2`（#216/#223 顺带收紧至 183 项）｜**Wave 4 终态收口基准**：`origin/main@5fa30ad2`（经 `--shrink` 收紧至 **66 项**，相对 Wave 0 净降 **-141 项 / -68.1%**，相对 Wave 1 开工 `1c885b41` 净降 **-123 项 / -65.1%**）
>
> **状态声明**：本文档与 `tools/readability-ratchet.json` 为本仓唯一可读性治理台账；所有实测数值均由 `python tools/check_readability_ratchet.py` 在对应基准提交上实测采集，未验证项均明确标注，不替代独立复审、CI 门禁、部署上线或业务验收。
>
> **关联权威文档**：[自动化防回归规则（GUARD-21 ～ GUARD-26）](../arch-governance/06-guardrails.md) · [编码、分层对象与接口契约规范](coding-and-api-conventions.md) · [AGENTS.md](../../../AGENTS.md)

---

## 1. 上游来源、统一接口与执行接点

### 1.1 三件工具与统一接口契约

| 组件 | 上游分支 | 上游源 SHA | 核心文件 | 接口 / 职责 |
|---|---|---|---|---|
| 前端与小程序采集器 | `feat/readability-frontend-metrics` | `8306c48e11dc93a82ffd968bc9ac06d68d9d5b95` | `tools/readability_frontend.py`、`clients/admin-web/scripts/collect-readability.mjs`、`verification/js/fe-readability-metrics.test.mjs`、`verification/python/test_readability_frontend.py` | 暴露 `collect(root: Path) -> dict[str, dict[str, int]]`，产出 `frontend_file_lines`、`frontend_component_use_state`、`mini_app_wxss_lines` |
| Java AST 采集器 | `feat/readability-java-recovered` | `816338de75e4512a155343b9b36c7328b9853e43` | `tools/readability_java.py`、`tools/readability/JavaReadabilityAudit.java`、`verification/python/test_readability_java.py` | 暴露 `collect(root: Path) -> dict[str, dict[str, int]]`，基于 JDK 17 `com.sun.source` AST 产出 `java_method_lines`、`java_control_depth`、`java_business_map`、`java_magic_string` |
| 统一棘轮引擎 | `feat/readability-ratchet-engine` | `2ac7a2bf2b9ba22cc4bfb1b0bd236bb1d796e4ed` | `tools/check_readability_ratchet.py`、`verification/python/test_readability_ratchet.py` | 懒加载双采集器，统一 canonical 阈值、基线持久化（`tools/readability-ratchet.json`）、可信基线防扩线、`--shrink` 单调收紧与 `--strict` 零债检查模式 |

### 1.2 CI 与本地入口、依赖顺序与防绕过约束

| 执行入口 | 实际调用位置 | 依赖顺序 | 防绕过与 fail-closed 保证 |
|---|---|---|---|
| **GitHub Actions `Quality Gate`** | `.github/workflows/quality-gate.yml`（步骤 `Verify readability ratchet gate`，紧随 `Verify Python collaboration and automation tests` 之后） | `Set up Java 17` + `Set up Node.js`（22）+ `Set up Python`（3.11）+ `pip install -r tools/requirements.txt` + `python tools/build_console.py`（确保 `clients/admin-web/node_modules/typescript` 已安装）→ `test:fe-all`（含 `fe-readability-metrics.test.mjs`）→ `unittest discover`（含全部 3 套可读性 Python 单测）→ `Verify readability ratchet gate` | `pull_request` 显式 fail-closed 拉取 `github.event.pull_request.base.sha`（`push` 到 `main` 拉取非全零 `github.event.before`）并传入 `--base-ref "$BASE_SHA" --allow-initial-baseline`：强制 `compare_baseline_monotonicity` + `intersect_min_baselines`，**严禁同 PR 新增豁免键或抬高上限**；任一采集失败均退出非零，绝不当零 |
| **GitHub Actions `PR Governance`** | `.github/workflows/pr-governance.yml`（步骤 `Run pure-Python governance, collaboration, and ratchet-engine tests`） | 仅需 Python 3.11 + Git（无 Node/Java 依赖） | 运行纯 Python 协作/治理及 `test_readability_ratchet.py`；将 `tools/readability-ratchet.json` 登记为共享热点文件（`tools/git_policy.py`）并由 `.github/CODEOWNERS` 保护 |
| **本地一键预检** | `tools/pre_pr_check.py`（步骤 `readability-ratchet`） | 若改动涉及 Java / 前端 / 小程序 / `tools/` 且新工作树缺少 `clients/admin-web/node_modules`，先执行 `fe-install`（`npm --prefix clients/admin-web ci`），再执行 `python-tests` 与 `readability-ratchet`（传 `--base-ref <base> --allow-initial-baseline`） | 与 CI 镜像一致，在推送前本地阻断新违规与基线膨胀 |
| **前端单测聚合** | `clients/admin-web/package.json`（`test:readability-metrics` 已并入 `test:fe-all`） | 依赖 `clients/admin-web/node_modules` | 锁定 `countLines`、`memo(forwardRef)`、同名局部组件消歧与依赖缺失非零退出 |

---

## 2. 治理前后全仓真实指标对照（7 项计数分 6 组）

> - **Wave 0 初始基线（#212，`main@90e719ef`）**：**207 项**（`tools/readability-ratchet.json` 首次落盘）。
> - **Wave 1 开工基线（#213/#214 后，`main@1c885b41` / `333f0846`）**：**189 项**。
> - **Wave 4 前棘轮基线（#216/#223 顺带收紧后，`main@5fa30ad2` 收紧前）**：**183 项**。
> - **Wave 4 终态收口（`origin/main@5fa30ad2`，85 份治理与独立修复 PR 全部双绿合入并经 `python tools/check_readability_ratchet.py --shrink` 单调收紧）**：**66 项**（本次 `--shrink` 共收紧 **124** 条：移除已达标条目 **117** 条 + 下调剩余上限 **7** 条，`added=0`、`raised=0`、`thresholds_identical=True`）。
> - **门禁有效性实测**：Wave 1 已完成 6 组 fail-closed 反例实测（注入魔法字符串、同 PR 扩线加键、篡改阈值、Java 语法错误、TS 语法错误、缺失 `typescript` 依赖），全部退出非零阻断。

| 组号 | 指标组（6 组） | 指标键（7 项） | 阈值 | Wave 0(#212) | Wave 1(`1c885b41`) | Wave 4 前基线 | Wave 4 终态扫描(`5fa30ad2`) | Wave 4 终态基线 | 相对 Wave 0 / Wave 1 变化 | 终态剩余构成（40 例外 + 26 暂缓） | 对应 GUARD |
|---|---|---|---|---:|---:|---:|---|---:|---|---|---|
| 1 | `frontend_file_lines` | `frontend_file_lines` | `<= 450` 行 | 79 | 78 | 76 | 360 文件 | **44** | **-35 (-44.3%)** / -34 (-43.6%) | 28 项 B 类已审架构例外 + 16 项显式暂缓（4 项 Tier A-2 余项 + 12 项 C 类） | `GUARD-22` |
| 2 | `frontend_component_use_state` | `frontend_component_use_state` | `<= 8` 个 | 37 | 37 | 36 | 211 组件 | **10** | **-27 (-73.0%)** / -27 (-73.0%) | 0 例外 + 10 项显式暂缓（4 项 Tier A-2 余项 + 6 项 C 类） | `GUARD-23` |
| 3 | `mini_app_wxss_lines` | `mini_app_wxss_lines` | `<= 400` 行 | 1 | 0 | 0 | 1 文件 | **0** | **-1 (-100.0%)** / 0 | **全仓清零**（#214） | `GUARD-22` |
| 4 | `java_method_complexity` | `java_method_lines` | `<= 65` 行 | 48 | 48 | 47 | 2775 方法/构造器 | **7** | **-41 (-85.4%)** / -41 (-85.4%) | **全部 7 项均为已审架构例外**（0 非例外业务方法残留） | `GUARD-24` |
| 4 | `java_method_complexity`（同组） | `java_control_depth` | `<= 4` 层 | 7 | 7 | 7 | 2775 方法/构造器 | **0** | **-7 (-100.0%)** / -7 (-100.0%) | **全仓清零**（#235/#238/#247/#262/#293） | `GUARD-24` |
| 5 | `java_business_map` | `java_business_map` | `<= 0` 处 | 19 | 19 | 17 | 260 文件 | **5**（共 9 处） | **-14 (-73.7%)** / -14 (-73.7%) | **全部 5 文件均为已审架构例外**（0 非例外业务 Map 残留） | `GUARD-25` |
| 6 | `java_magic_string` | `java_magic_string` | `<= 0` 处 | 16 | 0 | 0 | 208 文件 | **0** | **-16 (-100.0%)** / 0 | **全仓清零**（#213 + #219 盲区补漏 + #236） | `GUARD-26` |
| **合计** | **6 组** | **7 项** | — | **207** | **189** | **183** | 360 前端 / 211 组件 / 2775 Java 方法 | **66** | **-141 (-68.1%)** / **-123 (-65.1%)** | **40 项已审架构例外 + 26 项低优先前端显式暂缓；全部后端/小程序非例外债务清零** | `GUARD-21`～`GUARD-26` |

---

## 3. 扫描范围、排除清单、实际覆盖限制与人工边界

### 3.1 前端与小程序（`readability_frontend.py` + `collect-readability.mjs`）

- **扫描范围（`origin/main@5fa30ad2` 终态实测）**：
  - `frontend_file_lines`：`clients/**` 下扩展名为 `.ts`、`.tsx`、`.js`、`.jsx`、`.css`、`.wxss`、`.wxml`、`.wxs`、`.scss`、`.less` 的手写源文件（终态共 **360** 个文件，含 `clients/mini-program/app.wxss`）。
  - `frontend_component_use_state`：上述范围内的非 `.d.ts` `.ts/.tsx/.js/.jsx` 文件中由 TypeScript AST 识别的 React 函数组件（按 `<repo-rel-posix>#<ComponentName>` 独立键计数，终态共 **211** 个组件）。
  - `mini_app_wxss_lines`：`clients/mini-program/**` 中文件名为 `app.wxss` 的样式文件（当前 1 个文件 `clients/mini-program/app.wxss`，实测 6 行）。
- **排除目录与文件**：
  - 排除目录名：`generated`、`node_modules`、`dist`、`build`、`coverage`、`.vite`、`.cache`、`.turbo`、`.git`、`miniprogram_npm`。
  - 非源码文件（`.json`、`.md` 等）与 `.mjs` 门禁/采集脚本（如 `clients/admin-web/scripts/*.mjs`）不计入 `frontend_file_lines`。
  - `use*` 自定义 Hook 不作为 React 组件计入 `frontend_component_use_state`。
- **实际覆盖限制与运行依赖**：
  - 强依赖 Node.js 22 及已安装的 `clients/admin-web/node_modules/typescript`（新工作树须先执行 `npm --prefix clients/admin-web ci`；缺失时明确报错退出非零）。
  - `mini_app_wxss_lines`（`<= 400`）仅专项约束 `app.wxss`；其余页面级 `*.wxss`（最大 `pages/detail/index.wxss` 351 行）归入 `frontend_file_lines <= 450` 约束。
  - 组件拆分若只是机械把 `useState` 挪入超大无内聚自定义 Hook，静态计数虽下降但可读性未改善，须由代码评审把关（本轮所有前端 PR 均通过独立复审证伪，未出现此反模式）。

### 3.2 Java 后端（`readability_java.py` + `JavaReadabilityAudit.java`）

- **扫描范围（`origin/main@5fa30ad2` 终态实测，已修正 Wave 0 台账的静态计数口径偏差）**：
  - `java_method_lines` & `java_control_depth`：`market-*/src/main/java/**/*.java`（终态共 **323** 个生产源文件、**2775** 个带方法体方法与构造器；不含 `src/test/java`、`verification/java`、`tools/` 与 Flyway 迁移脚本 `market-app/src/main/flyway`）。
  - `java_business_map`：`market-domain`、`market-case`、`market-api`、`market-trigger` 四个业务与边界模块（终态共 **260** 个文件；不覆盖 `market-infrastructure`、`market-app`、`market-types`）。
  - `java_magic_string`：`market-domain`、`market-case` 两个核心业务模块（终态共 **208** 个文件；不覆盖 `market-api`、`market-trigger`、`market-infrastructure`、`market-app`、`market-types`）。
- **代码内显式命名排除项（已评审基础设施与兼容边界）**：
  - `java_business_map` 整文件豁免（4 个）：`DiagnosticLogPort.java`（无框架结构化观测端口）、`HttpEnvelope.java`、`ResponseShape.java`、`HistoricalSnapshot.java`（HTTP 通用投影与历史快照过滤基础设施）。
  - `java_business_map` 方法级豁免（5 处）：`ApiRouter.{logRejection,requestFields}`（构造观测日志字段）；`RecordLegacyStocktake.fingerprintFields`、`ScalarRequests.fingerprintFields`、`InvoiceCases.redFlushFingerprint`（历史命令幂等指纹兼容：仅写入非空可选扩展字段，严禁硬改固定 `record` 破坏哈希兼容）。
  - `java_magic_string` 协议/非业务豁免：外部协议访问器/变量（`tradeState`、`currency`、`providerStatus`、`refundFact.status()`）、外部 HTTP 状态码字面量（`*_HTTP_NNN`）、ISO-4217 货币/标准 HTTP 方法/加密与格式常量（`CNY`、`GET`、`POST`、`SHA_256`、`JSON` 等）以及显式操作确认短语（`DELETE`、`CONFIRM`）。
- **实际覆盖限制（无 Maven classpath 的纯语法 `JavacTask.parse()`）与人工边界**：
  - `java_business_map` 仅识别显式参数化的 `Map<String, Object>` / `Map<String, ?>` 声明（含 `var x = new LinkedHashMap<String, Object>()`）；不推断裸原生 `Map`、无显式类型声明的 `Map.of(...)` 与自定义实现 `Map` 的子类。
  - `java_magic_string` 仅识别 `equals`/`equalsIgnoreCase`/`Objects.equals` 中的直接大写字面量（`^[A-Z][A-Z0-9_]{1,}$`）；不覆盖 `switch` 分支、`Set.of(...).contains(...)`、常量别名引用、小写或混合大小写业务字符串。Wave 1 PR `#219` 与 Wave 2 B3a PR `#236` 已对此盲区完成全量人工审计与受控枚举/常量替换。
  - **人工保留边界**：`DashboardQueryService.java`（终态 `java_business_map = 3`）及 `QueryFacade.dashboard`（终态 `1`）返回有序 `Map<String, Object>` 系按细粒度权限动态裁剪指标键的已评审架构例外（见 `coding-and-api-conventions.md` §2.6），严禁破坏“未授权键物理缺席”安全契约；其余已审保留例外详列于 §4。

---

## 4. 终态剩余基线全量清单、架构例外理由与显式暂缓登记（共 66 项）

> 以下清单与 `tools/readability-ratchet.json`（经 `--shrink` 后）逐项 1:1 对应，无一遗漏。

### 4.1 已全仓清零的 3 项指标（0 项残留）

1. **`mini_app_wxss_lines`（1 → 0）**：PR `#214`（`1c885b41`）将 `clients/mini-program/app.wxss` 从 2019 行拆至 6 行（`styles/01..05-*.wxss` 210–323 行）并下沉 9 页专属 `index.wxss`（最大 351 行），静态层叠守恒 261=179+82 且经微信开发者工具真模拟器 7 页前后截图验证。
2. **`java_magic_string`（16 → 0）**：PR `#213`（`c4781d2d`）清零全部 16 处 AST 检出项；PR `#219`（`6832ac03`）与 `#236`（`ce3f50c4`）进一步清零静态扫描盲区（`Set.of`/`contains`/`switch` 中裸角色、裸命令名与裸错误码字符串）。
3. **`java_control_depth`（7 → 0）**：经 `#235`（`CatalogProjectionRebuild.compare` 5→3）、`#238`（`RestoreIntegrityVerifier.verify` 6→1、`JdbcQueries.queryNewestPage` 5→3、`MarketFlywayMigrator.listPrimaryKeyColumnsLowerCase` 5→4）、`#247`（`JdbcKeyRotation.reencryptSensitiveAggregates` 7→3）、`#262`（`LegacyStockReview.loadMerchantHistory` 5→1）、`#293`（`ReliabilityJobs.expireUnderLease` 5→1）全仓清零。

### 4.2 `java_method_lines` 剩余 7 项（全部为已审架构例外，0 业务方法残留）

| # | 文件与方法签名 | 终态行数 | 类别 | 架构保留理由 |
|---:|---|---:|---|---|
| 1 | `market-app/.../LocalServer.java#LocalServer.main(String[])` | 166 | 已审架构例外 | 唯一 HTTP 启动与生命周期编排根（CLI/配置/优雅停机），顺序直白、无业务分支嵌套；强拆仅制造碎片化私有跳板 |
| 2 | `market-app/.../RuntimeWiring.java#RuntimeWiring.<init>(...)` | 158 | 已审架构例外 | 全仓唯一无框架显式手工 DI 装配根（清晰展示 7 模块完整依赖 DAG）；人为切块会隐匿构造顺序与依赖拓扑 |
| 3 | `market-infrastructure/.../RecordJsonCodec.java#RecordJsonCodec.convertType(Object,Type,boolean)` | 134 | 已审架构例外 | 零三方依赖递归 JSON↔Java 泛型/Record/枚举类型转换分发器，内聚单一类型分派职责 |
| 4 | `market-case/.../ReadAccessPolicy.java#ReadAccessPolicy.buildMatrix()` | 99 | 已审架构例外 | 声明式 RBAC 资源-作用域权威权限矩阵总表，集中呈现便于安全审计与防遗漏核对 |
| 5 | `market-infrastructure/.../RecordJsonCodec.java#RecordJsonCodec.Parser.value(int)` | 77 | 已审架构例外 | 递归下降 JSON 词法/语法值解析器核心状态机，强拆会导致递归深度与状态流分散 |
| 6 | `market-infrastructure/.../RecordJsonCodec.java#RecordJsonCodec.write(Object,StringBuilder,int)` | 76 | 已审架构例外 | 递归 JSON 序列化器核心分发方法，集中保障键序与转义一致性 |
| 7 | `market-infrastructure/.../SnapshotUpcasters.java#SnapshotUpcasters.defaults()` | 74 | 已审架构例外 | 声明式历史聚合快照 schema 升级注册表，集中维护版本演进链最易审查 |

### 4.3 `java_business_map` 剩余 5 文件 / 9 处（全部为已审架构例外，0 非例外残留）

| # | 文件 | 终态处数 | 类别 | 架构保留理由 |
|---:|---|---:|---|---|
| 1 | `market-case/.../DashboardQueryService.java` | 3 | 已审架构例外 | `dashboard(...)` 按调用方实时持有的平台/商家细粒度权限动态裁剪指标键，未授权财务/经营键必须**物理缺席**而非置 `null`（安全契约，已登记于 `AGENTS.md` 并由 `DashboardAndCartCharacterizationTest` 锁死） |
| 2 | `market-case/.../QueryFacade.java` | 1 | 已审架构例外 | 仅余 `dashboard(...)` 一处透传 `DashboardQueryService.dashboard` 动态权限裁剪结果（其余 7 处已由 `#240`/`#268`/`#287`/`#289` 全部强类型化清零） |
| 3 | `market-case/.../ResourceListEnricher.java` | 3 | 已审架构例外 | `recordToMap` 通用列表扁平富化边界，向多种异构领域 `Record` 动态追加 `_detail`/`_inventory`/`_conditionReviewRequired` 等元字段，避免为每种列表实体复制十余套重复扁平 DTO；`enrichListings` 长方法已由 `#279` 收敛至 9L |
| 4 | `market-trigger/.../PublicRouteHandler.java` | 1 | 已审架构例外 | `handleHealth` 触发层线缆适配：仅当 `bankTransferEnabled=true` 时才写入 `bankPayee`（关闭时键物理缺席），且健康探测字段经 `SpecialContract.HEALTH` 显式投影 |
| 5 | `market-case/.../FulfillmentCases.java` | 1 | 已审架构例外 | 仅余 `attributeHistoricalRefund` L326 条件审核留痕 `TreeMap<String, Object> audit`（传入 `EventJournal.recordReview` 按字典序落盘持久化，4 项佐证凭证键仅在 `requiresSupportingDocuments=true` 时写入；`lookupPickupByCode` 已由 `#302` 强类型化为 `PickupLookupView`） |

### 4.4 `frontend_file_lines` 剩余 44 项（28 项 B 类已审架构例外 + 16 项显式暂缓）

> 注：经 `#265`（`5fa30ad2`）拆分后，`clients/admin-web/src/services/api.ts` 已由 1743 行收敛至 **45 行**（退出超标）；按 #264 复审要求在此永久备案其 45L 薄组合入口理由：① 全仓 52 处源码调用点与运行时测试统一依赖 `api` 实例方法与 `this` 绑定，避免无意义的 52 文件大面积导入抖动；② `scripts/verify-fe-architecture.mjs:623,649` 与契约 C042 硬绑定 `services/api.ts` 内的 `health()` 503 降级能力标记解码逻辑，故其直接承载 `health()` 方法体与 6 个严格无环 DAG 子模块（`apiCore`/`apiMappers`/`apiProductMapper`/`platformReads`/`platformOpsReads`/`platformCommands`，均 ≤439L）的组合根（非空转桶）；未来若彻底拆除 `api` 聚合对象须单独立项同步改造架构门禁并分批迁移全部调用点。

1. **B 类 — 已审架构合理例外（28 个文件，0 `useState`，经 #271/#272 评审确认，不建议强行碎拆）**：
   - **已模块化 Web CSS 样式表（19 个文件，466–971L，0 JS/状态逻辑）**：已完成按商城/商家/基础域分片，继续二次碎拆会破坏样式级联顺序与可读性且无业务维护收益——`styles/storefront/{01-base-header-hero,02-cards-and-controls,03-detail-and-shop,04-cart-and-checkout,05-buyer-center-auth-footer,06-u1-matrix-and-toolbar,07-u1-cart-checkout-buyer,08-u1-disclosures-responsive}.css`（8 份）、`styles/merchant/{01-shell-and-tables,02-badges-pagination-drawers,03-forms-and-gallery,04-shipping-pickup-aftersales,05-dashboard,06-settings-suppliers-portal,07-responsive-and-f2}.css`（7 份）、`styles/{02-governance-suppliers,03-primitives-overlays,04-detail-evidence-batch,05-ops-finance-f0}.css`（4 份）。
   - **单源词典 / 纯类型定义 / 演示 Mock / 纯图标与无状态格式化/派生模型库（9 个文件，463–758L，0 `useState`，0 网络请求）**：集中维护单一权威事实更利于一致性校验（如 `fe-error-parity.test.mjs`），人为拆分反增查找跳转成本——`pages/merchant/offers/wholesaleCreateModel.ts`（758L）、`mock.ts`（703L）、`types.ts`（685L）、`domain/platformDashboardModel.ts`（658L）、`domain/errorCatalog.ts`（647L）、`pages/storefront/storefrontFormat.ts`（542L）、`pages/storefront/storefrontTypes.ts`（515L）、`constants/domainLabels.ts`（503L）、`pages/storefront/StorefrontIcons.tsx`（463L）。
2. **Tier A-2 显式暂缓余项（4 个文件，其跨租户 `handleLoadMore*` 闭包竞态高危缺陷已由 `FT-00` PR `#270` 全部根治，纯结构拆分留待后续业务迭代触及时顺手推进）**：
   - `pages/merchant/OffersPage.tsx`（1227L / 24 US）、`pages/merchant/MerchantAfterSalesPage.tsx`（1163L / 9 US）、`pages/management/SettingsPage.tsx`（820L / 17 US）、`pages/merchant/ClearanceLotsPage.tsx`（706L / 15 US）。
3. **C 类 — 低收益显式暂缓项（12 个文件，经 #271/#272 确认暂缓，随后续功能变更按需收敛）**：
   - **稳定基础 UI 原语 / 应用壳 / 单一职责 Hook（7 个文件，0–5 `useState`）**：`components/ui.tsx`（907L）、`pages/storefront/CatalogGrid.tsx`（854L）、`App.tsx`（851L）、`components/Overlays.tsx`（779L）、`pages/storefront/CartDrawer.tsx`（730L / 5 US）、`hooks/useWorkspaceDatasets.ts`（590L）、`pages/storefront/checkout/useCheckoutQuotePreview.ts`（579L）。
   - **低风险只读/微超阈值或旧向导页（5 个文件）**：`pages/merchant/MerchantDashboardPage.tsx`（700L）、`pages/products/ProductEditor.tsx`（628L / 15 US）、`pages/management/OrdersPage.tsx`（596L）、`pages/management/InventoryPage.tsx`（508L / 9 US）、`pages/Dashboards.tsx`（492L）。

### 4.5 `frontend_component_use_state` 剩余 10 项（0 例外，全部归属显式暂缓清单）

> 全部 27 个超高风险/高热组件（`BuyerCenterView` 48→7、`StorefrontApp` 36→6、`WholesaleCreateDrawer` 30→4、`PermissionsPage` 29→8、`SupplierPortalPage` 28→7、`ClearanceCreateDrawer` 28→4、`SuppliersPage` 26→7、`CheckoutModal` 26→6、`ShippingPage` 23→6、`OrderDrawer` 22→6、`ClearanceReviseDrawer` 22→3、`QuoteEditor` 22→5、`Products.tsx#ProductPage` 20→7、`ProductDetailModal` 19→4、`StoreSettingsPage` 19→6、`PlatformFinancePage` 17→7、`MerchantsPage` 16→7、`InquiriesPage` 13→8、`RefundsSection` 13→3、`AfterSalesOpenModal` 12→2、`InvoiceRequestModal` 12→4、`PaymentsSection` 11→6、`Buyer#AuthFormCore` 11→7、`Buyer#MerchantApplyFormCore` 9→7、`BankClaimModal` 10→4、`ReconcileStatementModal` 9→4、`AfterSalesPage` 9→4）均已收口达标。

剩余 **10 项** 均纳入后续业务迭代按需收敛：
- **Tier A-2 余项（4 项）**：`OffersPage`（24）、`SettingsPage`（17）、`ClearanceLotsPage`（15）、`MerchantAfterSalesPage`（9）。
- **C 类页面与短弹窗（6 项，其中 4 个弹窗文件长度均 ≤376L）**：`ProductEditor`（15）、`BuyerAddressBookPanel`（12）、`CategoryDictionaryModal`（10）、`InventoryPage`（9）、`HistoricalRefundAttribution`（9）、`LegacyStocktakeReview`（9）。

---

## 5. 波次执行闭环、外部工作树归档与 `--strict` 启用评估

### 5.1 波次执行状态总览（Wave 0 ～ Wave 4 全线收官）

| 波次 | 目标焦点 | 终态 | 核心交付与合并 PR 数 |
|---|---|---|---|
| **Wave 0** | 可读性采集器、统一棘轮引擎、CI/预检接入与初始 207 项基线 | **已完成（已合入）** | `#212`（`90e719ef`），GUARD-21 ～ GUARD-26 全链路接入 |
| **Wave 1** | Java 魔法字符串清零 + 盲区常量补漏 + fail-closed 实测 + 小程序 `app.wxss` 模块化 | **已完成（已合入）** | 3 份治理 PR（`#213`/`#214`/`#219`）+ 1 份独立 P1 修复 PR（`#228` Finding-G1），`java_magic_string` 与 `mini_app_wxss_lines` 双清零 |
| **Wave 2（后端）** | `java_business_map` 强类型读模型与 `ResponseShape` Record 投影 | **已完成（已合入）** | 8 份 PR（并行 `#223` + 专项 B `#222`/`#236`/`#240`/`#257`/`#268`/`#287`/`#289`），非例外 `java_business_map` 经 W3-12b `#302` 全部清零，仅余 5 项架构例外 |
| **Wave 2（小程序）** | 小程序 5 大核心 JS 模块（`api.js`、`checkout`、`detail`、`order`、`aftersales`）拆解与缺陷修复 | **已完成（已合入）** | 11 份 PR（`#217`/`#220`/`#224`/`#225`/`#229`/`#237`/`#241`/`#242`/`#243`/`#244`/`#245`，含 3 份独立 `fix`），小程序端零超标文件、微信真模拟器截图全通过 |
| **Wave 2（Web 管理端与商城）** | Web 10 大热点 + Tier A-1（11 文件）+ Tier A-2 核心（7 文件）及并发/卸载/跨租户独立修复 | **已完成（已合入）** | 45 份 PR（并行 `#216` + 专项 C `#221`/`#226`/`#232`/`#234`/`#248`–`#254`/`#256`/`#259`/`#260`/`#263`–`#267`/`#269`–`#278`/`#280`–`#286`/`#288`/`#290`/`#294`–`#298`/`#301`，含 14 份独立 `fix`） |
| **Wave 3（后端复杂度）** | `java_control_depth` 全清零 + 全部非例外 `java_method_lines` 治理 + F-LC-07 独立修复 | **已完成（已合入）** | 16 份 PR（`#218`/`#227`/`#235`/`#238`/`#239`/`#246`/`#247`/`#255`/`#258`/`#261`/`#262`/`#279`/`#291`/`#292`/`#293`/`#302`，含 1 份独立 P1 `fix` `#255`），`java_control_depth` 清零至 0，`java_method_lines` 非例外归零 |
| **Wave 4（最终收口）** | 全仓重采集、棘轮 `--shrink`、`--strict` 实测评估、#234 幂等注释收尾与终期交付报告 | **本 PR 收口** | `tools/readability-ratchet.json` 单调收紧（207→189→183→**66**），同步台账终期报告与 `WechatPaymentCases.AbnormalRefundResolvePayload` 1 行幂等指纹注释 |

### 5.2 外部会话工作树归档（已闭环，零残留外部占用）

Wave 1 初期避让的 2 个外部并行工作树均已正常合入主线并删除，当前 `git worktree list` 确认零外部并行工作树占用：
- `refactor-wave2-storefront-api-buyer-split` → 已于 **PR #216**（`380f1c7e`，2026-12-04T03:04:44Z）合入主线并清理工作树。
- `refactor-wave2-catalog-detail-typed-views` → 已于 **PR #223**（`73731ce4`，2026-12-04T03:30:32Z）合入主线并清理工作树（同时交付 `ResponseShape.Fields.toFieldMap` Record 投影能力）。

### 5.3 `--strict` 模式启用条件诚实评估（含实跑记录）

- **实跑命令与输出**：于 `origin/main@5fa30ad2` 执行 `--shrink` 后实跑 `python tools/check_readability_ratchet.py --strict` → **退出码 `1`（FAIL）**：
  - 已达标零失败（3 项）：`mini_app_wxss_lines`（`failures=0`）、`java_magic_string`（`failures=0`）、`java_control_depth`（`failures=0`）；
  - 非零项（4 项）：`frontend_file_lines`（44 超标 + 44 `STRICT_BASELINE_NOT_EMPTY` = 88）、`frontend_component_use_state`（10+10 = 20）、`java_method_lines`（7+7 = 14）、`java_business_map`（5+5 = 10），合计 66 处超阈值（全部对应 §4 列明的 40 项已审架构例外 + 26 项低优先前端显式暂缓）。
- **结论：不建议在全仓范围启用全局 `--strict` 模式**。原因清晰且可审查：
  1. 在本次 `--shrink` 将 `mini_app_wxss_lines`、`java_magic_string`、`java_control_depth` 三项基线字典清零后，现有 `--base-ref` 单调棘轮门禁已对该三项指标施加**等效硬零容忍保护**（任何新增 1 处违规立即阻断 PR 与 CI）。
  2. 剩余 66 项中 **40 项（60.6%）为经独立评审确认的合理架构例外**（7 项 Java 启动装配根/声明式表/递归 JSON 编解码器、5 文件 Java 权限裁剪看板/通用列表富化/健康探针/条件审计快照边界、28 份前端已模块化 CSS 与纯词典/类型/Mock/图标库）。
  3. 若强行开启全局 `--strict`，只能在“破坏合理架构与兼容契约进行机械碎拆”或“不断扩大采集器白名单制造虚假零债”之间二选一，二者均直接违反本仓“业务正确性与最小必要复杂度优先、禁止扩白名单凑通过”的治理铁律。
  4. **推荐长期运行机制**：保持 `quality-gate.yml` 与 `pre_pr_check.py` 当前 `--base-ref` 单调棘轮模式在 **66 项紧基线** 上持续运行（绝对禁止新债与回退），并对 26 项低优先前端暂缓项在未来业务需求触及时执行 `--shrink` 机会式收紧。

---

## 6. 专项 E / 任务十：全仓可读性治理最终交付报告（9 项完备版）

### 6.1 开工基准与最终主线 SHA

- **Wave 0 门禁引入前基准**：`main@fdad7b16`（#212 落地 `90e719ef`，207 项超标基线）。
- **本轮治理开工基准**：`main@1c885b41`（#213/#214 已合并，189 项超标基线；同期首个合并的基线台账 PR `#219` 位于 `6832ac03`）。
- **Wave 4 收口前全部治理合并后主线 SHA**：`origin/main@5fa30ad262a818852ae6c9360d4e0f054ed1c650`（含全部 **85** 份治理与独立修复 PR，全仓 `OPEN_PRS = 0`；本 Wave 4 收口 PR 合并后将以新 squash SHA 作为任务 1 最终主线归档点并确认最终 `main` push CI 绿灯）。

### 6.2 治理前后指标对照

详表见 **§2**：
- **总超标基线项**：**207 → 189 → 183 → 66**（相对 Wave 0 净减 **-141 项 / -68.1%**，相对 Wave 1 开工 `1c885b41` 净减 **-123 项 / -65.1%**）。
- **全清零项（3 项）**：`mini_app_wxss_lines`（1→**0**）、`java_magic_string`（16→**0**）、`java_control_depth`（7→**0**）。
- **后端非例外全清零项（2 项）**：`java_method_lines`（48→**7**，-85.4%，余 7 项均为架构例外）、`java_business_map`（19→**5 文件 / 9 处**，-73.7%，余 5 文件均为架构例外）。
- **前端核心热点显著收敛项（2 项）**：`frontend_component_use_state`（37→**10**，-73.0%）、`frontend_file_lines`（79→**44**，-44.3%，含 28 项 B 类已审架构例外 + 16 项显式暂缓）。

### 6.3 各 Wave 执行状态

详表见 **§5.1**：Wave 0、Wave 1、Wave 2（后端 / 小程序 / Web）、Wave 3 全部 **100% 完成并无 `--admin` 双绿合入 `main`**；Wave 4 随本 PR 正式收口。

### 6.4 实际改造文件及其设计理由

全战役坚持**行为先锁、先拆后改、缺陷单拆、不引入新框架或投机工厂**的工程原则：
1. **Java 领域、用例与触发层强类型化（Wave 1 & Wave 2，`#213`/`#219`/`#222`/`#223`/`#236`/`#240`/`#257`/`#268`/`#287`/`#289`/`#302`）**：
   - 将受控枚举/常量替代业务魔法字符串并清零盲区（`PermissionCatalog.ROLE_*`、`CommandId`、`ErrorCode`、`RefundSourcePool` 等）。
   - 用具名不可变 `public record`（`SupplierReconciliationReportView`、`IdentityView`/`MerchantAccessView`/`SupplierAccessView`、`CommandReceiptView`、`BankPayeeDisclosure`、`SupplierApiKeyView`、`PiiEncryptionStatusView`、`AdminJobRunResult`、`CartView`/`UnavailableCartLineView`、`ShopView`、`CatalogItemView` 6 场景变体、`PickupLookupView`/`PickupLookupLineView`）配合 `ResponseShape.Fields.toFieldMap` 替代易错的 `Map<String, Object>`；**以独立变体 record 与黄金 JSON 特征测试严格守住“条件缺省键物理缺席 vs 可空键显式 `null`”线缆契约**，零 OpenAPI/生成物漂移。
2. **Java 交易、退款、库存、履约、鉴权、定时任务与持久化复杂度治理（Wave 3，`#218`/`#227`/`#235`/`#238`/`#239`/`#246`/`#247`/`#258`/`#261`/`#262`/`#279`/`#291`/`#292`/`#293`/`#302`）**：
   - 按真实业务阶段拆解超长方法与深嵌套（`CheckoutCases`、`ReconciliationCases`、`HistoricalParcelRefunds`、`OrderShipments`、`AfterSalesCases`、`LegacyStockReview`、`FulfillmentCases`、`AuthorizationCases`、`ReadAccessPolicy`、`ReliabilityJobs`、`InvoiceCases`、`PaymentCases`、`WechatPaymentCases`、`WechatShippingSyncCases`、`EvidenceCases`、`ListingLifecycleCases`、`ClearanceListingFlow`、`WholesaleListingFlow`、`CartCases`、`ResourceListEnricher`、`ApiRouter`、`TrustedProxyResolver`、`SpecialRouteDispatcher`、`RestoreIntegrityVerifier`、`JdbcKeyRotation`、`DashboardProjectionRebuild`、`CatalogProjectionRebuild`、`JdbcQueries`、`MarketFlywayMigrator`、`AggregateEnvelopeCipher`、`BackupArchiveCipher`）。
   - 保持全仓 `@Transactional = 0`（显式 `CommandKernel`/`UnitOfWork` 事务边界不变）、严格守住锁顺序（如 `UserAccount → Order → Shipment → AfterSalesCase`）、锁定重构前后查询次数零放大、保持历史命令幂等指纹与恢复校验字节级兼容。
3. **小程序全量模块治理（`#214`/`#217`/`#224`/`#229`/`#237`/`#241`/`#243`–`#245`）**：
   - `app.wxss` 2019→6L 分层模块化并下沉 9 页样式；将 `utils/api.js`（541→412L）、`pages/checkout/index.js`（1445→410L）、`pages/detail/index.js`（631→403L）、`pages/order/index.js`（629→404L）、`pages/aftersales/index.js`（676→364L）按纯视图模型/事务句柄/核价对账/下单提交拆离，全部经 `test:mp-checkjs` 与微信开发者工具真模拟器截图等价验证。
4. **Web 管理端与商城核心热点拆解（`#216`/`#221`/`#226`/`#234`/`#248`–`#251`/`#254`/`#256`/`#259`/`#260`/`#263`–`#265`/`#269`/`#271`/`#274`–`#278`/`#280`/`#282`/`#284`/`#286`/`#290`/`#294`/`#295`/`#297`/`#301`）**：
   - 将服务层 `merchantApi.ts`（1909→333L）、`storefrontApi.ts`（#216）与 `services/api.ts`（1743→45L）拆为无环领域 DAG；将 `BuyerCenterView`（2361L/48 US→447L/7 US）、`CheckoutModal`（1797L/26 US→180L/6 US）、`ProductDetailModal`（1756L/19 US→374L/4 US）、`StorefrontApp`（1319L/36 US→449L/6 US）、`InquiriesPage`（1441→437L）、`SuppliersPage`（1406→443L）、`WholesaleCreateDrawer`（1392→447L）、`SupplierPortalPage`（1340→448L）、`Products`（1198→407L）、`ShippingPage`（1121→441L）、`QuoteEditor`（1033→433L）、`MerchantsPage`（986→423L）、`OrderDrawer`（970→443L）、`StoreSettingsPage`（960→446L）、`Buyer`（907→336L）、`PermissionsPage`（828→368L）、`AfterSalesPage`（801→283L）、`ClearanceCreateDrawer`/`ReviseDrawer`（765→245L / 634→305L）、`AfterSalesOpenModal`（639→337L）以及平台财务工作台全部 5 文件（`PlatformFinancePage` + 4 子分区 + `BankClaimModal`）拆为高内聚子组件、`useReducer` 判别联合与纯模型函数，零 UI 改版、零 `any`、零内联 `style={{}}`。
5. **走查伴生发现的 19 份独立缺陷修复 PR（严格与重构剥离，均先 RED 复现后 GREEN 修复）**：
   - 后端（2 份）：`#228`（Finding-G1 买家注销被已取消退款永久阻断）、`#255`（F-LC-07 多行共享 `stockId` 核价超卖与预占覆盖）。
   - 小程序（3 份）：`#220`（结算核价过期响应竞态）、`#225`（商品详情重试误传 tap 事件 404）、`#242`（银行水单同版本倒序覆盖与查单收口）。
   - Web（14 份）：`#232`（结算支付互斥与切号竞态）、`#252`（批发发布抽屉 Blob URL/草稿/重入）、`#253`（买家中心物流竞态与 11 项写互斥）、`#266`（看货预约翻页跨店与回复重入）、`#267`（代发单翻页/密钥互斥/定时器）、`#270`（`FT-00` 7 页 8 处 `handleLoadMore*` 跨租户串写闭包缺陷）、`#272`（财务 6 写组件同步互斥与卸载守卫）、`#273`（商品详情切换重置/重入/混批矩阵对齐后端）、`#281`（订单发货抽屉 6 写互斥与延期校验）、`#283`（发货页与自提台跨商家写污染与按钮可见禁用）、`#285`（代发门户跨供应商在途写污染与面单模态框竞态）、`#288`（店铺设置跨商家 Logo 串写与重入）、`#296`（报价编辑抽屉 Blob URL/重入/下架卸载）、`#298`（清仓新建/修订抽屉 Blob URL/重入/下架卸载）。

### 6.5 保留的架构例外及原因

详表见 **§4.2 ～ §4.5**：总计保留 **40 项已审架构例外**（Java 方法长度 7 项、Java 业务 Map 5 文件 9 处、前端 B 类 28 份模块化 CSS 与单源词典/类型/Mock/纯模型库，外加已达标的 45L `services/api.ts` 薄组合根备案）与 **26 项低优先前端显式暂缓项**（含 4 个已根治分页 bug 的 Tier A-2 余项及 C 类页面/短弹窗），均未提高阈值或扩大白名单。

### 6.6 PR、提交、CI 与测试证据（严格按证据等级分层）

- **主线 PR 完整统计（`#212` ～ `#302` 共 88 份已合入 PR）**：
  - **治理与独立修复 PR（85 份，全部独立复审 `APPROVE` + 远端 CI 双绿 + 无 `--admin` squash 合入 `main`）**：
    - Wave 0 / Wave 1 / 并行外部 Wave 2（4 份）：`#212` (`90e719ef`)、`#213` (`c4781d2d`)、`#216` (`380f1c7e`)、`#223` (`73731ce4`)
    - `gov-java`（5 份，含 Wave 1 补漏 + Finding-G1 + W3-10/11）：`#219` (`6832ac03`)、`#228` (`9320b2af`)、`#239` (`f38eff51`)、`#246` (`4172ba75`)、`#258` (`eafb1220`)
    - `gov-java-infra`（5 份，W3-08/09 + W3-12a/12b）：`#235` (`64312582`)、`#238` (`d444930e`)、`#247` (`e8120caf`)、`#279` (`08a6a59b`)、`#302` (`b9d2c52b`)
    - `gov-java-query`（7 份，专项 B 强类型治理）：`#222` (`6fe54971`)、`#236` (`ce3f50c4`)、`#240` (`79379b6a`)、`#257` (`af996d0f`)、`#268` (`43c1a6a3`)、`#287` (`ad78e4fb`)、`#289` (`465a51ef`)
    - `gov-java-complex`（8 份，专项 D + F-LC-07）：`#218` (`5eafaf12`)、`#227` (`5131995d`)、`#255` (`8d7ec0c4`)、`#261` (`b9875314`)、`#262` (`54acece1`)、`#291` (`3174c1ae`)、`#292` (`ed41fe86`)、`#293` (`013992cc`)
    - `gov-miniapp`（15 份，小程序 7 + 前端 Tier A-1 8）：`#214` (`1c885b41`)、`#217` (`75a5ebf8`)、`#220` (`98ac2a99`)、`#229` (`52d4c75d`)、`#243` (`7a7706a4`)、`#244` (`476073c9`)、`#245` (`32423876`)、`#270` (`72fa5bca`)、`#271` (`4579056c`)、`#272` (`1c4aa896`)、`#274` (`b560f157`)、`#275` (`b52b1bf4`)、`#276` (`1dbc9d9e`)、`#277` (`e4c7074b`)、`#278` (`56cb88b8`)
    - `gov-miniapp-pages`（11 份，小程序页面 5 + 前端 Tier A-1 6）：`#224` (`c8332039`)、`#225` (`12e767a8`)、`#237` (`100087ce`)、`#241` (`35e702b0`)、`#242` (`1f12f67e`)、`#280` (`0a5d288d`)、`#281` (`98f992b3`)、`#282` (`e1c55bdd`)、`#283` (`c4b79ec1`)、`#284` (`9ce2d8e2`)、`#285` (`564b4623`)
    - `gov-web-buyer`（6 份，W2C-06/08）：`#234` (`a7e413e5`)、`#253` (`b11b8cff`)、`#254` (`f7733f24`)、`#256` (`66b701fe`)、`#269` (`eba9d7e1`)、`#273` (`994a0ea7`)
    - `gov-web`（12 份，W2C-01/07/09/10a + Tier A-2）：`#221` (`45598f46`)、`#232` (`0e443e1a`)、`#249` (`d168788e`)、`#250` (`221c11f9`)、`#251` (`2f14940c`)、`#259` (`a367e1ea`)、`#260` (`e400a503`)、`#286` (`d67c2736`)、`#288` (`d180946a`)、`#290` (`77c6a691`)、`#294` (`134737dc`)、`#301` (`7480e123`)
    - `gov-web-admin`（12 份，W2C-02/03/04/05 + Tier A-2）：`#226` (`5b05d096`)、`#248` (`3cb9cef0`)、`#252` (`82767400`)、`#263` (`0f796bd5`)、`#264` (`b4821f20`)、`#265` (`5fa30ad2`)、`#266` (`7d4bd2df`)、`#267` (`31e7a42b`)、`#295` (`61c2a413`)、`#296` (`4be0927c`)、`#297` (`99fd9fbf`)、`#298` (`8b3168ba`)
    - Wave 4 终期收口 PR：本 PR（待合入后确认最终 `main` push CI 绿灯）。
  - **同期非可读性专项伴生 PR（3 份，单独区分不混入治理计数）**：`#215` (`333f0846` 演示种子脚本修复)、`#231` (`0ec91e71` 演示种子幂等性修复)、`#233` (`71a57e7b` Phase 4.0 全站验收基线文档)。
- **证据等级诚实分层**：
  1. **已编码 + 本地构建/静态门禁/全量单测与 ArchUnit 通过**：全 85 份治理 PR 与本 Wave 4 收口 PR 均通过 `python tools/pre_pr_check.py`（Spotless、OpenAPI/客户端零漂移 `verify.py` 225/225 + `API_DOCS_GATE_OK`、`generate_baseline.py --check`、`readability-ratchet`、`oxlint` 0/0、`tsc -b && vite build`、`test:arch` 254 模块 0 违规、`test:mp-checkjs`、`client-verification.cjs` 46/46、`check_delivery.py` 194/0）与全量 Surefire/Node/Python 测试（终态 Java Surefire **564/564** PASS、前端 `test:fe-all` **466/466** PASS、Python 单测 **68/68** PASS、独立复审员 detached worktree 对抗探针与 RED→GREEN 验证全通过）。
  2. **本地真实 MySQL 8.0.31 集成/并发实测通过**：全部高风险持久化、并发、退款、库存、恢复与密钥轮换切片（`#218`/`#228`/`#235`/`#238`/`#247`/`#255`/`#261`/`#262`/`#291`/`#292`/`#293`）均在独立一次性 MySQL 8.0.31 实例（作者 + `gov-review-be-2` 独立双跑）通过 `-Pmysql-it`（含 `CyclicBarrier` 并发抢占与 `backup_market.py`/`restore_verify.py` 演练）。
  3. **本地无头浏览器 Playwright E2E 与微信开发者工具真模拟器通过**：Web 核心终态 PR 通过 `live-behavioral-e2e.cjs --spawn` B001–B011 **11/11 PASS**；小程序治理全线通过微信开发者工具真模拟器前后同尺寸截图对比（`#214` 6 页 0.0000% / `detail` 0.6691% 修复吻合、`#224`/`#237`/`#241`–`#245` SHA-256 逐字节一致）。
  4. **远端 GitHub Actions CI（含 CI MySQL 8.4 + 无头浏览器 E2E + Docker 运行时校验）通过并已无 `--admin` 合入 `main`**：全部 85 份 PR 均在 `PR Governance` + `Quality Gate` 双 `SUCCESS` 后无 `--admin` squash 合并（前驱 `main@5fa30ad2` push CI `Quality Gate` Run `47296085833` 已触发）；本 Wave 4 PR 合入后将盯绿最终 `main` push CI。
  5. **明确未验证项**：**未部署上线、未接入真实外部微信支付 V3 / 对公银行真实资金通道实测、未接入真实第三方 WMS / 快递面单生产通道实测、未完成签字业务验收**。

### 6.7 未解决问题及风险等级

| 编号 / 事项 | 风险等级 | 当前状态与处置口径 |
|---|---|---|
| **真实支付 / 银行 / WMS / 物流生产通道实测与签字业务验收** | **P0（发布门禁，非代码治理范围）** | 治理期间严格保持沙箱/模拟隔离与人工门控，待后续 Phase 4 业务验收与通道联调专项按规程推进 |
| **`F-LC-01`（`CartCases` 取消勾选跳过校验语义）与 `F-ROLE-02/I1`（`PermissionsPage` 权限口径）** | **P1（待产品/业务拍板项）** | 属明确业务决策项，本轮严格按既有 v2.1 权威行为零改动保留并加特征测试锁死，不越权改写业务口径 |
| **26 项显式暂缓低优先前端项（8 项 Tier A-2 余项［4 文件 × 行数/`useState` 双指标］+ 18 项 C 类条目［12 文件 + 6 组件］）** | **P2（技术债可控）** | 其中 4 项 Tier A-2 页面的 P0 跨租户 `handleLoadMore*` 闭包缺陷已由 `#270` 根治；全部 26 项均受 66 项棘轮基线锁死防膨胀，随未来需求触及顺手 `--shrink` 收敛 |
| **`CatalogItemView.WholesaleDetailView.withMixedPolicy` 未使用辅助方法（#497 备忘）** | **P3（零运行时风险）** | 无外部调用、无安全或语义影响，可在后续目录小改动时顺手移除 |
| **`#234` 复审备忘（`WechatPaymentCases.AbnormalRefundResolvePayload` 幂等指纹注释）** | **已随本 Wave 4 PR 关闭** | 已补充 1 行注释明示字段名、顺序与 `null` 语义参与历史命令幂等指纹不得调整 |

### 6.8 对后续 Phase 4 验收的影响

1. **直接扫清 19 项可影响 Phase 4 验收的真实生产级缺陷**：在业务验收启动前即通过 RED→GREEN 独立修复闭环了买家注销死锁（`#228`）、共享 `stockId` 并发核价超卖与预占覆盖（`#255`）、7 页跨租户分页串写（`#270`）、代发门户/发货页/店铺设置跨租户在途写污染（`#283`/`#285`/`#288`）、财务 6 写组件双击重入与卸载泄漏（`#272`）、结算/买家中心/商品详情/报价与清仓抽屉竞态与混批矩阵校验偏差（`#232`/`#252`/`#253`/`#266`/`#267`/`#273`/`#281`/`#296`/`#298`）及小程序 3 项交互/对账缺陷（`#220`/`#225`/`#242`），显著降低 Phase 4 联调返工成本。
2. **零破坏 Phase 4.0 验收基线与 API 契约**：全线保持 `80` 命令 / `116` 路径 / `170` Schema / `V1–V8` 迁移脚本 / `15` 小程序页面 / `17` 份 SDD 零漂移，`#233` Phase 4.0 验收基线完全有效；同时沉淀了 564 项 Java Surefire、466 项前端单测与真实挂载回归测试、68 项 Python 治理单测、MySQL 集成测试及 66 项紧棘轮门禁，为 Phase 4 验收阶段的问题定位与安全改错提供强回归防线。

### 6.9 独立结论：是否建议正式结束全仓代码治理专项

**结论：建议在本 Wave 4 收口 PR 合并且最终 `main` push CI `Quality Gate` 绿灯后，正式结束【任务 1 全仓可读性与可维护性治理专项】。**

核心依据：
1. **高风险业务主干 100% 收官**：Java 端全部非例外方法长度、全部控制流嵌套深度、全部业务魔法字符串（含扫描盲区）及全部非例外无类型业务 Map 均已 **100% 清零**；小程序端全部 WXSS 与 5 大 JS 页面热点 **100% 清零**；Web 端全部核心主链路与财务/权限/商家/商品/履约/代发/售后/报价/清仓热点均已收敛至门禁阈值内。
2. **收益与成本拐点明确**：剩余 66 项中 40 项为经独立审查确认的架构合理例外，26 项为低优先前端余项（其高危跨租户分页 bug 均已修完）；继续投入专项重构的边际收益已显著低于风险与维护成本。
3. **长效防回退机制已固化**：经本次 `--shrink` 收紧后的 66 项 `tools/readability-ratchet.json` 已由 `quality-gate.yml`、`pr-governance.yml`、`pre_pr_check.py` 与 `CODEOWNERS` 四重锁死，可长期自动守住本轮全部治理成果。

---

## 7. 后续日常维护的棘轮收紧操作规范

未来业务 PR 若顺手收敛了 §4 中任一显式暂缓项，请在同分支按以下三步单调收紧基线：

1. 完成代码改动与业务测试后运行：
   ```powershell
   python tools/check_readability_ratchet.py --shrink
   ```
2. 确认 `git diff -- tools/readability-ratchet.json` **仅包含上限下调或条目移除**，绝不允许抬高阈值或新增豁免键。
3. 推送前执行本地镜像校验：
   ```powershell
   python tools/check_readability_ratchet.py --base-ref origin/main --allow-initial-baseline
   python tools/pre_pr_check.py
   ```
