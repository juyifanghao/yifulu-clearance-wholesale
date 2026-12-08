> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../README.md)。

# 整改执行记录

> 状态严格区分：已编码 / 已编译 / 行为测试 / 真实 MySQL / 浏览器 / 已合并 / 已部署。

## 基线（`origin/main@9707e11`）

| 项 | 命令 | 结果 | 时间 |
|---|---|---|---|
| 编译 + Spotless | `mvn -B -ntp -DskipTests verify` | BUILD SUCCESS | 2026-11-30 |
| 行为验证 | `python tools/verify.py` | **225 passed / 0 failed**（Core 173、WeChat 42、Round4 10），196 生产源文件 | 2026-11-30 |
| 生成物零漂移 | 同上后 `git status --short` | 干净 | 2026-11-30 |

验证边界：`verify.py` 使用 Memory + File（含重启）；微信为 fake Wire；**未跑 MySQL**。

## 基线更正事件

- 首次 worktree `arch-governance` 基于本地 `main@750b967`（PR #64），落后 `origin/main@9707e11` **38 个提交**。
- 该分支上的 4 个提交（guardrails、局部去重、存储契约）与审计结论基于过期代码，**不合并**，仅作证据保留。
- 本 worktree `arch-governance-v2` 从 `origin/main` 新建；所有路径/行号重新锚定。旧报告中的混批/履约态/微信退款巡检问题已在主线修复（见 `02-problem-inventory.md` FIXED-ON-MAIN）。

## 批次

### BATCH-01 架构门禁补齐（已编码 / 已编译 / 测试通过，未合并）

- **范围**
  - `market-app/src/test/java/com/yifulu/market/ArchitectureTest.java`：新增
    - `domain_is_deterministic`：domain 不得调用墙钟/随机源。
    - `domain_has_no_io_dependencies`：domain 不得依赖 SQL/网络/文件 IO。
    - `case_has_no_io_dependencies`：case 不得依赖 SQL/网络/文件 IO。
  - `market-app/src/test/java/com/yifulu/market/AggregateRegistryTest.java`：每个具体 `Aggregate` 必须有非空 `@AggregateCode`、在 `AggregateTypes.ALL` 注册；注册表无重复且 `type(code)` 可回环。
- **证据**
  - `mvn -pl market-app -am test -Dtest=ArchitectureTest,AggregateRegistryTest`：Tests run 17, Failures 0, Errors 0（ArchUnit 15 + Registry 2）。
  - `mvn spotless:apply`；`mvn -B -ntp test`：**241 tests, 0 failures, BUILD SUCCESS**。
- **行为变化**：无（仅测试）。
- **回滚**：删除两个测试文件中的新增规则。
- **剩余风险**：尚未覆盖“每个 ReadView 都有授权规则”“summary 绑定 commit”；分别计划在 BATCH-06 / BATCH-05。

### BATCH-02 局部去重与死代码（GOV-04/06/10/13/14）

- **范围（行为等价）**
  - `PaymentCases`：`hasVoucherRecord` + `hasSubmittedVoucher` 合并为 `hasVoucher(tx, payment, state)`；`null` 表示任意状态；保留 `hasVoucherSubmitted`/`hasSubmittedVoucher` 调用签名。
  - `ResourceQueryService`：`maskOrder` / `maskOrder(order, hideCost)` / `maskOrderSupplierCost` 收敛为单一重建方法，保留“是否脱敏手机号/是否隐藏供应商成本”开关，并携带 `sellerType`。
  - `AfterSalesCase.isTerminal(state)`：替换 `AfterSalesCases` 与 `IdentityCases` 两处重复 `{CLOSED, REFUNDED}`。
  - 删除无调用方的 `Cart.Item.offerId()`。
  - `ApiRouter`：upload/reconcile 两段 preflight 错误/日志处理提取为 `guardedPreflight`，保留“认证成功后 actor 才曝光给日志”的语义。
- **证据**
  - `mvn -B -ntp -DskipTests verify`：BUILD SUCCESS，Spotless 全绿。
  - `mvn -B -ntp test`：**241 tests, 0 failures**。
  - `python tools/verify.py`：**225 passed / 0 failed**（Core 173、WeChat 42、Round4 10）。
  - `git status`：无生成物漂移。
- **行为变化**：无（等价重写；preflight actor 日志时机未变）。
- **回滚**：单提交回滚。
- **剩余风险**：水单扫描仍为 O(owner 水单数)，本批只去重不优化索引。

### BATCH-03 存储契约一致性基线（GOV-07）

- **范围（仅测试）**
  - `market-app/src/test/java/com/yifulu/market/RepositoryContract.java`：共享语义断言。
  - `RepositoryContractTest.java`：Memory、File、File 重启恢复。
  - `RepositoryContractMySqlIT.java`：有 `ALLOW_TEST_DATABASE=true` 与 `MYSQL_TEST_URL=..._test` 时运行；否则跳过。
- **覆盖**：插入/读取、显式新版本、过期 CAS -> `VERSION_CONFLICT`、owner 过滤、id 游标、limit、merchant+state 过滤、newest 游标分页、`findAll` 去重保序、claim 幂等/冲突/释放。
- **证据**
  - `mvn -B -ntp test`：**244 tests, 0 failures**（含新增 3 项契约测试）。
  - **真实 MySQL 未执行**：本机无运行中的 MySQL（Docker 未启动，`MYSQL_TEST_URL` 未设置）。
- **已知差异**：重复插入时 Memory/File 抛 `DUPLICATE_OR_BAD_INSERT`，JDBC 抛 `DATABASE_CONSTRAINT_CONFLICT`；契约暂只断言 `BusinessException`，未改错误码。
- **行为变化**：无（仅测试）。

### BATCH-04 文档漂移与仓库卫生（GOV-15/17）

- **修正**
  - `README.md`：基线 `main@9707e11`；命令/路径/Schema → **80 / 114 / 160**；小程序 → **15 页（5 tabBar + 10 子页）**。
  - `docs/api/README.md`：**114 路径 / 160 Schema / 80 命令**。
  - `docs/README.md`：基线 `main@9707e11`；同一计数；新增 `engineering/ddd-*`、`phase2-business-audit`、`adr/*` 档案索引。
  - `docs/product/00`：基线、15 页、80 命令/114 路径；验证边界改为 Core 173 + WeChat 42 + Round4 10、Client 44、HTTP 73、MySQL M001–M022。
  - `docs/04`：小程序 15 页。
  - `docs/HANDOFF.md`：命令注册表 9 个（含 Supplier、Invoice）。
  - `.gitignore`：新增 `.idea/`、`*.iml`、`artifacts/`、`docs/learning-guide/`。
- **证据**
  - `python tools/check_delivery.py`：`{"passed": 118, "failed": 0}`。
  - `git status`：仅上述文档与 `.gitignore`。
- **行为变化**：无（仅文档/忽略规则）。
- **剩余**：机器可读基线工件与“文档计数漂移即失败”的门禁留待 BATCH-05。

### BATCH-05 机器基线工件与漂移门禁（GOV-15/GUARD-07）

- **范围**
  - `tools/generate_baseline.py`：从 `openapi.json`、`command-registry.json`、`db/migration`、`mini-program/app.json` 计算命令数/路径数/Schema 数/迁移头/小程序页数；`--write` 生成，`--check` 校验。
  - `docs/api/baseline.json`：生成并入库。
  - `tools/check_delivery.py`：新增 “Documented baseline counts match contracts and app config”，CI 自动执行。
  - `README.md`：迁移说明 V1–V3 → V1–V4。
- **校验范围**：基线 JSON 与真实工件一致；`README.md`、`docs/api/README.md`、`docs/README.md`、`docs/product/00` 的命令/路径/Schema/页面计数与真实值一致。
- **证据（含反证）**
  - `python tools/generate_baseline.py --check`：通过。
  - 将 `baseline.json.commands` 改为 79：`--check` 退出 1，报 `baseline.commands: committed 79 != actual 80`。
  - 将 `README.md` 的 80 改为 79：`--check` 退出 1，报 `README.md: commands=79 != actual 80`。
  - 恢复后 `--check` 通过；`python tools/check_delivery.py`：`{"passed": 121, "failed": 0}`。
- **行为变化**：无（工具/文档）。
- **剩余**：验证 summary 的 commit/时间/预期 ID 绑定仍待 BATCH-06（GOV-16）。

### BATCH-06 验证证据绑定与门禁强度（GOV-16）

- **范围**
  - `tools/verify.py`、`tools/http_acceptance.py`、`verification/js/client-verification.cjs`、`verification/js/live-behavioral-e2e.cjs`：summary 新增 `commit`、`dirty`、`startedAt`、`finishedAt`。
  - `tools/check_delivery.py`：新增 `assert_summary_evidence`，要求 summary 的 commit 等于当前 `HEAD`（`--allow-stale` 仅本地调试）；core/http/client 的最小通过数从 1 提升到 **200/60/35**。
  - `docs/HANDOFF.md`：本地验证命令加入 `-Pmysql-it`，说明 summary 绑定与 `--allow-stale`。
- **证据（含反证）**
  - 重新生成：`verify.py` 225、`client-verification.cjs` 45、`http_acceptance.py --spawn` 73；summary 均带 commit/timestamps。
  - `python tools/check_delivery.py --require-results`：`{"passed": 121, "failed": 0}`。
  - 将 core summary 的 commit 改为 `deadbeef`：门禁退出 1，报 commit ≠ HEAD。
  - 将 core summary 的 passed 改为 199：门禁退出 1，报低于 200。
  - 重新生成后恢复通过。
- **行为变化**：无业务行为；门禁更严格。
- **剩余**：预期 ID 集合（而非仅数量）尚未实现；`Polly` 式的“套件名称/ID 集合相等”留待后续。

### BATCH-07 单一读授权矩阵（GOV-01，行为等价）

- **范围**
  - `market-case/.../ReadAccessPolicy.java`：新增单一 `ReadRule` 表（`platformList`/`platformResource`/`merchant`），`platformRead` 与 `merchantReadPermissions` 改为查表；`authorizeResource` 的简单权限分支改为查表。保留 `roles`/`listings`/`shipments`/`dispatches` 的对象级钩子与 owner/ADMIN 快速路径。
  - `market-app/src/test/java/com/yifulu/market/ReadAccessMatrixTest.java`：每个 `ReadView` 必须有规则；权限前缀正确；**显式锁定 `shipments` 列表/资源分叉**；关键视图权限快照。
- **行为保持**
  - `shipments`：列表允许 `platform.order.read` 或 `platform.aftersales.decide`，单资源仍只允许 `platform.order.read`（现状分叉，未擅自放宽/收紧）。
  - 其余视图的列表/资源/商家权限集合逐项映射自原代码。
- **证据**
  - `mvn -pl market-app -am test -Dtest=ReadAccessMatrixTest`：4/4。
  - `mvn -B -ntp test`：**248 tests, 0 failures**。
  - `python tools/verify.py`：**225 passed / 0 failed**（含 Round4 RBAC 10 项）。
- **未执行**：HTTP/浏览器/真实 MySQL；权限矩阵的端到端可见性仍以现有 Round4/HTTP 用例为边界。
- **需要人工确认**：`shipments` 分叉最终语义（放宽单资源 vs 收紧列表）会改变现有可见性，需产品/安全确认；本批仅将其显式化并加测试锁定。
- **回滚**：单提交回滚。

### BATCH-08 API-Key 命令并入统一幂等内核（GOV-03）

- **范围**
  - `CaseSupport`：新增 `writeWithIdentity(actor, command, receipt, type, authenticate, guard, action, receiptGuard, auditKey)`；`write(...)` 委托同一内核；`executeAndRecord` 接受显式审计键。
  - `FulfillmentCases.supplierApiShip`：改用 `writeWithIdentity`，删除手工回执/审计/补偿与 `replayShipment`；保留 API-Key 认证、`(supplierId, externalShipmentNo)` 幂等键、`hash(extNo)` 审计键与重放归属校验。
- **行为等价点**
  - 回执 ID/指纹/类型、审计动作与 `requestKey`、`supplier:<id>` 行为主体保持不变。
  - 首次执行仍做派单归属、行存在、订单为快递的校验；重放只做“回执解码 + 供应商归属/派单一致”校验，与原实现一致。
- **证据**
  - `mvn -B -ntp test`：**248 tests, 0 failures**。
  - `python tools/verify.py`：**225 passed / 0 failed**；CoreVerification 覆盖 supplier API 的错误 key、幂等重放、同键异载荷冲突、供应商停用/失效；HTTP 覆盖真实路由。
- **未执行**：真实 MySQL（无测试库）、真实承运商。
- **边界**：`LogisticsQueryCases.issueWaybill` 仍是“意图→外部取号→事实”流程，非单事务内核复制；后续单独建模。

### BATCH-09 多 Agent 并行开发协议（GOV-18）

- **范围**
  - `.github/CODEOWNERS`：为 `ApiRouter`、`CommandCatalog`、`Commands`、`ReadView`、`ReadAccessPolicy`、`CaseSupport`、5 个生成物、迁移、巨型验证文件指定 owner review。
  - `docs/engineering/parallel-work.md`：基线协议、单写者文件、共享聚合锁序、测试 ID、生成物、测试库隔离、合并清单。
  - `docs/README.md`：索引新增该文档。
- **目的**：把“从最新 origin/main 开始、生成物单写者、共享聚合锁序、测试 ID 不重编号、summary 绑定 HEAD”变成可执行的协作规则。
- **验证**：文档与 CODEOWNERS 为静态文件；`python tools/check_delivery.py`：121 检查通过（CODEOWNERS 不影响现有检查）。
- **行为变化**：无（工程协作规则）。

### BATCH-10 前端死代码清理（GOV-19 部分）

- **范围**
  - 删除 11 个确认无引用的导出：`TrendChart`、`MerchantDashboard`、`SupplierEmpty`、`startingUnitPriceCents`、`buildSpecGroups`、`AFTERSALES_STATE_EXPLAIN`、`AsyncResourceState`、`loadMerchantOffersMap`、`loadMerchantClearanceLots`、`loadMerchantShipments`、`loadMerchantAfterSalesDetails`。
  - 保留 `resolveOrderThumbProduct`：它原位于 `MerchantDashboard` 同一区间，但被 `OrderMiniTable` 使用；删除死组件时一并恢复该辅助函数。
  - 清理因此不再使用的 import（`SiblingSkuItem`、`SpecOptionGroup`、`Quote`、`Section`、两处 `EmptyState`）。
- **证据**
  - `npm --prefix clients/admin-web run lint`：0 错误（`oxlint --deny-warnings`）。
  - `npm --prefix clients/admin-web run build`：`tsc -b && vite build` 成功。
  - `python tools/check_delivery.py`：`{"passed": 121, "failed": 0}`。
- **行为变化**：无（仅删除无引用代码；构建与类型检查通过）。
- **剩余**：三套传输/401/错误映射、四套错误码文案、业务规则副本与巨型页面拆分仍待后续批次。

## 最终验证（分支 HEAD，2026-11-30）

| 检查 | 命令 | 结果 |
|---|---|---|
| 编译 + Spotless | `mvn -B -ntp -DskipTests verify` | BUILD SUCCESS |
| Spring/JUnit/ArchUnit | `mvn -B -ntp test` | **248 tests, 0 failures** |
| Java 行为 | `python tools/verify.py` | **225 passed / 0 failed**（Core 173、WeChat 42、Round4 10） |
| 客户端契约 | `node verification/js/client-verification.cjs` | **45 passed / 0 failed** |
| 真实 HTTP + 重启 | `python tools/http_acceptance.py --spawn` | **73 passed / 0 failed** |
| 无头浏览器 E2E | `node verification/js/live-behavioral-e2e.cjs --spawn` | **9 passed / 0 failed**（B001–B009） |
| 交付门禁 | `python tools/check_delivery.py --require-results --require-browser` | **121 passed / 0 failed** |
| 证据绑定 | 检查 summary | `core/client/http/browser` 均绑定同一 `commit`，`dirty=false` |
| 生成物漂移 | `git status --short` | 干净 |

**未执行**：真实 MySQL（本机无运行中的测试库）、真实微信支付/退款、真实银行流水、真实物流/电子面单。上述结果不代表真实资金或生产验收。

> 说明：最终代码验证后追加的文档提交为非行为性变更；若在文档提交后运行 `check_delivery --require-results`，需重新生成 summary 以绑定新 HEAD（本分支已在最终状态下重新生成并通过）。
>
> BATCH-11 后复验：`mvn test` **251/0**、`verify.py` **225/0**、client **45/0**、HTTP **73/0**、`check_delivery --require-results` **121/0**（HEAD `5b001d7`）。浏览器 E2E **9/9** 在 BATCH-10 代码 `9f04175` 上通过；BATCH-11 仅改 `LIVE_MODE=true` 的 PII 默认，浏览器以 `LIVE_MODE=false` 运行，未重跑浏览器。

### BATCH-11 LIVE_MODE PII 明文读取 fail-closed（GOV-21）

- **范围**
  - `AggregateEnvelopeCipher.parseAllowPlaintextRead(env, liveMode)`：`LIVE_MODE=true` 且 `PII_ALLOW_PLAINTEXT_READ` 缺省时返回 `false`；显式 `true` 保留给受控迁移。
  - `forReadOnlyVerification` 继续使用开发默认（只读恢复演练）。
  - 新增 `PiiPlaintextDefaultTest`：live 缺省 fail-closed、dev 缺省保持 true、显式值优先。
- **证据**
  - `mvn -B -ntp test`：**251 tests, 0 failures**。
  - `python tools/verify.py`：**225 passed / 0 failed**。
  - `mvn -B -ntp -DskipTests verify`：BUILD SUCCESS。
- **未执行**：真实 MySQL `PiiEncryptionAndBackupIT`（本机无测试库）。
- **行为变化**：生产/预发布在未显式设置该变量时由“允许明文读取”改为“拒绝明文读取”，属于安全收紧；显式 `PII_ALLOW_PLAINTEXT_READ=true` 不受影响。

---

## Phase 3 FINAL 收官治理、防退化门禁固化与客观指标冻结（2026-12-03）

### 1. 收官专项范围（FINAL-01 ～ FINAL-06）

- **FINAL-01 受控 `ErrorCode` 契约与显式状态映射（`617a24a0` / #175）**：建立 `ErrorCode` + `ErrorCategory` + `ErrorCodeRegistry` 契约，将 `market-{api,domain,case,trigger}` 静态裸字符串 `BusinessException` 清零，并由 `HttpStatusMapper` 替代子串猜测状态码映射；新增 `ErrorCodeGovernanceTest` 与 `verification/python/test_error_code_gates.py`。
- **FINAL-02 领域枚举与权威标识收敛（`cb0ef3fc` / #184）**：收敛领域枚举 `CodedEnum.invalidError()`、26 项 `PermissionCatalog` 权限常量、83 项 `CommandId`（81 项 HTTP 命令）及 `OutboxEventType` / `AuditAction`；新增 `IdentifierAndEnumGovernanceTest`。
- **FINAL-03 Wave 5 装配收口与外部网关 JSON 加固（`5016a378` / #189）**：外部 HTTP 渠道统一经 `GatewayJsonMaps` 收窄 JSON 并转受控 `GatewayErrorCode`，消除不安全强转与 `RuntimeWiring` 重复实例；新增 `TypeSafetyAndGatewayHardeningTest`。
- **FINAL-04 核心守恒命名、长方法拆解与通配符导入清零（`1b64925d` / #190）**：优化领域守恒语义命名与长方法可读性，清零生产 Java 通配符 `import` 与死代码。
- **FINAL-05 管理端与小程序跨端类型安全收口（`d129bbf1` / #183）**：清空前端非入口非空断言 `!`，修复跨日 `Asia/Shanghai` 时区格式化、清仓报价分精度与 `txOutcome` 错误透传，启用小程序全量 34 文件 `test:mp-checkjs`，新增 `verification/js/fe-final05-quality.test.mjs`。
- **FINAL-06 永久防退化门禁固化与权威工程规范冻结（本批）**：
  - `CodeHygieneArchitectureTest`：落地 `GUARD-05`（`only_case_support_creates_command_receipts`，精确豁免 `LogisticsQueryCases.issueWaybill` 两阶段协议）与 `GUARD-14`（`concrete_repositories_explicitly_declare_find_for_update`，强制具体 `Repository` 显式声明 `findForUpdate(Class, String)`），均附带同文件反向证伪 `@Test`；
  - `tools/check_delivery.py` + `verification/python/test_code_hygiene_gates.py`：落地 `GUARD-18` 生产 Java 源码零通配符 `import` 门禁及正反向单测；
  - 同步更新 `AGENTS.md`、`docs/engineering/coding-and-api-conventions.md` 与 `docs/arch-governance/06-guardrails.md`。

### 2. Phase 3 FINAL 收官客观指标实测值（2026-12-03）

| 指标 | 实测结果 | 说明 |
|---|---|---|
| 生产 Java 文件数 | **315**（另含 1 个 Flyway Java 迁移，合计 **316**） | `market-*/src/main/java/**/*.java`（315）+ `V6__rebuild_catalog_history.java`（1） |
| 生产 Java 通配符 `import` 数 | **0** | `tools/check_delivery.py` 强制门禁（`import ...*;` / `import static ...*;`） |
| 生产 Java `@SuppressWarnings("unchecked")` 数 | **2** | 仅 `RecordJsonCodec` 基本类型装箱转换与 `FileUnitOfWork` 本地文件快照根对象读取 |
| `api/domain/case/trigger` 静态裸字符串错误码数 | **0** | `ErrorCodeGovernanceTest` 强制门禁 |
| `market-case` 裸权限字符串数 | **0** | `IdentifierAndEnumGovernanceTest` 强制门禁（全部引用 `PermissionCatalog`） |
| `javac -Xlint:unchecked,rawtypes` 生产编译警告数 | **0** | 全量 316 个主源码文件 `--release 17 -Xlint:unchecked,rawtypes` 零警告 |
| 前端 TypeScript `any` 数 | **0** | `clients/admin-web/src` 全部 115 个 TS/TSX 模块（含生成契约） |
| 前端非入口 `!`（`NonNullExpression`）断言数 | **0** | 除入口 `main.tsx` 挂载根节点 1 处外，其余 114 个业务/服务模块恒为 0 |
| 小程序 `test:mp-checkjs` 覆盖文件数 | **34** | `33` 个运行时 `.js`（`app` / `config` / `generated` / 14 `utils` / 1 `component` / 15 `pages`）+ `1` 个 `wx.d.ts` |
| `tools/check_delivery.py` 静态交付门禁通过项数 | **177 passed / 0 failed** | 含新增生产 Java 零通配符 `import` 门禁 |
| 本地全量预检 `python tools/pre_pr_check.py --all` | **11 / 11 PASS** | Spotless、契约零漂移、基线计数、Python 单测、前端构建与全量门禁、Maven 全量单测、交付与迁移锁全绿 |
