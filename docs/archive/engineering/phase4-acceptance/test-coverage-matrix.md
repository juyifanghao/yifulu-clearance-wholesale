> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# Phase 4.0 现有测试真实覆盖能力矩阵（Test Coverage Matrix）

> **验收固定基准 SHA（`PINNED_SHA`）**：`1c885b4128f9344e8e65358d52f170b0e5be21e3`（`origin/main`）  
> **核验口径**：本文逐文件核对 `PINNED_SHA` 源码、测试类、CI Workflow 定义、本地实跑日志（`Stage 1` + `Stage 2 MySQL 8.0.31`）与远端 CI `Quality Gate` Run `47252009263`（`mysql:8.4` + Docker 硬化冒烟）实测结果，**严禁将单测等同于完整业务生命周期覆盖、严禁将 CI 全绿等同于商业业务验收、严禁将历史 SHA 证据冒充固定 SHA 复验结果**。

---

## 1. 覆盖等级定义（`L0`–`L6`）与不可越级边界

| 等级 | 定义 | 本仓库真实载体 | 严禁越级声明边界 |
|---|---|---|---|
| **L0** | 仅有设计文档 | `docs/baseline/06..07`、`SDD-015/016`、`openapi-p0-vnext-proposal.json` 中的 vNext 候选能力 | 候选设计不是首期试点缺失功能 |
| **L1** | 存在代码实现 | 生产源码已落地但无自动化测试覆盖的分支/入口 | 代码存在 ≠ 已验证 |
| **L2** | 存在单元或静态契约测试 | JUnit `*Test`（`MemoryUnitOfWork`/`FileUnitOfWork`）、ArchUnit、`OfflineVerificationTest`/`tools/verify.py`（Core 173 + WeChat 42 + Round4 10 = 225）、进程内 `ApiRouter.handle` 矩阵（`CommandActorMatrixTest` 等）、`verification/js/*.test.mjs`、`client-verification.cjs`（Node + Mock `wx`，C001–C046）、`test:mp-checkjs`、Python 门禁单测（64 项） | 单测/进程内路由契约 ≠ 真实 HTTP / Spring Boot / MySQL 生命周期；Mock `wx` ≠ 小程序模拟器/真机 |
| **L3** | 经过真实 HTTP 请求验证 | `tools/http_acceptance.py --spawn`（真实 JDK `LocalServer` + `FileUnitOfWork` + 2 次进程重启，H001–H074）、`MarketApplicationTests`（`@SpringBootTest` + File 后端 3 项）、`SpringMySqlSmokeIT`/`tools/spring_mysql_smoke.py`/`tools/docker_smoke.py`（仅运维冒烟） | `LocalServer + File` HTTP 通过 ≠ MySQL 事务/锁/并发验证；运维冒烟 ≠ 业务交易链覆盖 |
| **L4** | 经过真实 Spring Boot + MySQL 业务生命周期验证 | **严格区分两档**：<br>• **`L4(全栈)`**：真实 Spring Boot fat-jar + MySQL 8 over HTTP（当前仅 `SpringMySqlBrowserE2EIT` 覆盖 B001–B011 涉及的 30 命令子集，以及 `seed_demo.py` 灌数验证）<br>• **`L4-DB`**：其余 26 个 `*IT.java`（含 `MySqlIT` 内部 24 项）通过 JDBC/`JdbcUnitOfWork` 直连真实 MySQL 8（未走 Spring Servlet/Filter/HTTP 栈） | 直连 `JdbcUnitOfWork` 证明了真实 MySQL 锁/CAS/迁移/并发，但不覆盖 Spring Servlet/Filter/JSON 序列化链路 |
| **L5** | 经过真实用户界面操作验证 | `live-behavioral-e2e.cjs`（Headless Chrome Playwright 实操 Web UI，B001–B011，支持 `--spawn` 与 `--spring-mysql`） | 仅覆盖 Web 端 B001–B011 实操场景（API 造数前置不算 UI 操作）；**微信小程序 15 页仅有 7 页模拟器静态渲染抽查，全站缺 L5 端到端操作证据** |
| **L6** | 经过真实外部渠道或实际业务方验收 | 真实微信支付/回调/原路退款/发货上报、正式小程序 AppID 真机提审、真实对公银行流水、真实物流/电子面单承运商、真实数电开票红冲、业务方 UAT 签收 | **当前全站 `L6 = 0`**（由 `LIVE_MODE=true`、`FUNDS_APPROVAL_REF` 等 fail-closed 门禁物理保护） |

---

## 2. 现有验证体系十大维度全量盘点（`PINNED_SHA=1c885b41`）

### 2.1 总览规模（源码与实跑日志交叉核实）
- **契约基线**：80 条 `/api/commands/*`（`CommandId` 83 项）、116 条 OpenAPI 路径、170 个 Schema、29 个 `ReadView`、26 个 `PermissionCatalog` 权限、398 个 `ErrorCode`、38 个聚合根、8 个迁移（`V1–V8`）、15 个微信小程序页面、17 份 SDD。
- **Java 测试资产（集中于 `market-app/src/test/java` + `verification/java/`）**：
  - **Surefire（单元/契约/架构）**：实跑 **89 个测试类文件 / 90 个 Surefire 执行套件（含嵌套测试类）、488 个测试、0 失败、0 错误、0 跳过**（含 `ArchitectureTest` 20 条、`CodeHygieneArchitectureTest` 7 条 `@ArchTest` + 7 条 `@Test` 负例、`OfflineVerificationTest` 内部 225 项、`MarketApplicationTests` 3 项）。
  - **Failsafe（`-Pmysql-it` 真实 MySQL 集成）**：实跑 **28 个 `*IT.java` 类、74 个测试、0 失败、0 错误、0 跳过**（含 `MySqlIT` 内部 24 项、`SpringMySqlBrowserE2EIT` B001–B011 11 项、`PiiEncryptionAndBackupIT`、`FlywayMySqlIT` 等）。
  - **`@Disabled` = 0**；**H2 / 伪数据库依赖 = 0**。

### 2.2 维度一：JUnit 单元 / 领域 / 用例 / 进程内路由契约（Surefire，90 类 / 488 项）

| 分类 | 代表测试类与范围 | 存储与宿主 | 覆盖等级 |
|---|---|---|---|
| 业务规则与专项回归单元 | `Phase2Pr01..04*Test`、`LegacyStockIdentityTest`(13)、`HistoricalShipmentRefundTest`(12)、`WechatShippingAcknowledgementTest`(29)、`ReceiptRecoveryAuthorizationTest`(28)、`HistoricalRefundSourceTest`(14)、`MerchantPayeeBackfillTest`(11)、`DashboardFactsTest`(7)、`JobCursorRecoveryTest`(7)、`BrowserSupervisorTest`(6)、`DashboardProjectionDriftRecoveryTest`(5)、`ClearanceQuoteExpiryProjectionTest`(3)、`CartCheckoutConsistencyTest`(3)、`PartialPickupHandoverTest`(3)、`PiiPlaintextDefaultTest`(3) 等 | `MemoryUnitOfWork` / `FileUnitOfWork` | **L2** |
| 进程内 HTTP 路由与角色契约 | `CommandActorMatrixTest`(20，覆盖 80/80 写命令 × 多角色 × 重放 × 撤权，产出 784 行矩阵)、`CommandRequestContractTest`(17)、`SpecialRouteContractTest`(14)、`ReadViewIdentityContractTest`(8)、`TxOutcomeAndReplayContractTest`(6)、`CommandReceiptQueryContractTest`(5)、`ReadAccessMatrixTest`(4)、`ScopedResponseContractTest`(3)、`PlatformReadContractTest`(3)、`CheckoutHttpContractTest`(2)、`AppointmentReplyContractTest`(2) | `ApiRouter.handle` + 内存仓储（非真实 TCP/Spring/MySQL） | **L2** |
| 领域状态机/枚举/Case 窄接口/基础设施 | 5 个领域枚举单测(42)、7 个 Case 拆分单测(29)、`LocalBlobStoreTest`(11)、`JdbcTransactionFailureTest`(6)、`LogisticsAdapterAndMapperTest`(5) 等 | 纯内存 / 临时文件 / JDBC 故障桩 | **L2** |
| 离线行为与微信密码学验证 | `OfflineVerificationTest`（与 `tools/verify.py` 共用）：`CoreVerification`(173) + `WechatVerification`(42，真实 RSA/AES-GCM 运算 + 假 Wire) + `Round4TradeAuthVerification`(10) = **225 项** | `MemoryUnitOfWork` + `FileUnitOfWork` 重启 | **L2** |
| Spring Boot 宿主单测（File） | `MarketApplicationTests`(3)：`/api/health`、Actuator、心跳退化 503、安全头、Mock `JobRunner` | `@SpringBootTest(RANDOM_PORT)` + `file` | **L3(File 运维)** |

### 2.3 维度二：ArchUnit 与静态/工程治理门禁
- **Java ArchUnit（27 `@ArchTest` + 7 负例 `@Test`）**：`ArchitectureTest`(20) 与 `CodeHygieneArchitectureTest`(7+7)，强制六边形依赖方向、聚合 `@AggregateCode`、领域确定性（无墙钟/随机/IO）、无浮点金额、显式 `findForUpdate`、新 DTO 后缀与字段预算。
- **治理与契约单测**：`ErrorCodeGovernanceTest`(4)、`IdentifierAndEnumGovernanceTest`(3)、`AggregateCodeCompatibilityTest`(3)、`ApiDocumentationGateTest`(4)、`DeliveryAndBaselineGateTest`(1)。
- **外部门禁脚本**：Spotless（8 模块）、可读性棘轮（`tools/check_readability_ratchet.py`，GUARD-21–26，`1c885b41` 基线 189 项 0 违规）、迁移 SHA-256 不可变锁（`db/migration.lock.json`）、`tools/check_delivery.py`（185 项含无通配符 import、OpenAPI 零漂移、响应与命令矩阵覆检、`compose.prod.yaml` fail-closed）、前端 `verify-fe-architecture.mjs`(125 模块 0 违规) + `oxlint --deny-warnings` + `tsc -b` + `test:mp-checkjs`。
- **Python 治理单测（9 文件 / 64 用例）**：`verification/python/test_*.py` 全部 64 项通过。
  - **CI 覆盖说明**：`pr-governance.yml` 为无 JDK/Node 轻量作业运行 7/9 套纯 Python 单测；**`quality-gate.yml`（对全部 PR 与 `main` push 无路径过滤触发）全量运行全部 9 套（64/64）及可读性棘轮门禁**（不存在门禁空洞）。

### 2.4 维度三：真实 MySQL 集成测试（Failsafe `-Pmysql-it`，28 类 / 74 项）
**核实结论**：全部 28 个 `*IT.java` 均真实连接 MySQL 8，**零 H2/内存/文件冒充**。在 `PINNED_SHA=1c885b41` 的本地隔离 MySQL `8.0.31`（端口 13306）与远端 CI `mysql:8.4`（Run `47252009263`）中均实测 **74/74 通过、0 跳过**。

- **仅 2 个走真实 Spring Boot fat-jar + MySQL over HTTP**：`SpringMySqlBrowserE2EIT`（1 入口含 B001–B011 共 11 场景，`L4+L5(Web)`）与 `SpringMySqlSmokeIT`（1 项运维冒烟，`L4-Ops`）。
- **其余 26 个为 `L4-DB`（JDBC/用例层直连 MySQL，未过 Spring HTTP）**：含 `MySqlIT`（内部 24 项 `M001–M020`+并发/TX-00/5k 对账）、`FlywayMySqlIT`(2)、`PiiEncryptionAndBackupIT`(1)、`AccountDeletionConcurrencyIT`(1)、`EvidencePublicationIT`(10)、`JdbcContentionIT`(5)、`Phase2Pr01ConcurrencyIT`(1)、`Phase2Pr02SnapshotIsolationIT`(1)、`Phase2Pr03PaymentFundsConcurrencyIT`(1)、`InvoiceClaimConcurrencyIT`(1)、`CatalogCutoverCounterexamplesIT`(5)、`CatalogProjectionRebuildIT`(4)、`HistoricalRefundSourceIT`(1)、`HistoricalShipmentRefundIT`(1)、`LegacyClearanceRestockIT`(4)、`LegacyStockIdentityIT`(7)、`LegacyWarehouseCountIT`(6)、`PickupCountIT`(1)、`ReturnShipmentDeadlineIT`(1)、`WaybillIdempotencyIT`(1)、`WechatSplitDeliveryIT`(6) 及以下 5 个带 `Assumptions` 守卫的 IT：
  - **⚠️ 静默跳过隐患（已实证在本地与 CI 均 0 skip，但需记录为治理卫生项）**：`DashboardProjectionMySqlIT`(4)、`DashboardQueryBenchmarkMySqlIT`(1，CI 1000 单加密耗时 16ms)、`MerchantPayeeBackfillMySqlIT`(3)、`MultiInstanceJobCoordinationMySqlIT`(1)、`RepositoryContractMySqlIT`(2) 使用 `Assumptions.assumeTrue(...)`；在漏配 `ALLOW_TEST_DATABASE=true` 或 `MYSQL_TEST_URL` 时会静默 `SKIP` 而非 fail-fast（与其余 23 个 IT 策略不一致）。

### 2.5 维度四：HTTP 契约测试与本地 HTTP 验收
- **进程内 HTTP 契约（L2）**：`CommandActorMatrixTest` 覆盖 80/80 写命令 × 角色/重放/撤权（784 观测点）；`check_response_coverage.py` 核验 172 行响应覆盖矩阵。
- **真实本地 HTTP 进程验收 `tools/http_acceptance.py --spawn`（`L3(File)`）**：启动真实 JDK `LocalServer + FileUnitOfWork`（含 2 次进程重启），实跑 **74/74（H001–H074）通过**。
  - **实际覆盖**：仅涵盖 **35/80 个写命令**；**45 个写命令完全未在 `http_acceptance.py` 中覆盖**（包括 `aftersales.{attributeRefundSource,dispute,inspect,return,withdraw}`、`appointment.{cancel,reply,request}`、`category.save`、`clearance.revise`、`finance.reconcile`、`identity.deleteAccount`、`inventory.{adjust,recordLegacyStocktake,verifyLegacyFulfillment,verifyLegacyRestockUnit}`、`invoice.{profileDelete,reject}`、`listing.resubmit`、`merchant.{member,restore,resubmit,storefront,suspend}`、`payment.{claimBank,reverseLate,verifyBank}`、`platform.userStatus`、`quotation.{accept,issue,request,withdraw}`、`refund.cancel`、`role.{binding,create,update}`、`shipment.{attributeHistoricalRefund,extendPickup}`、`supplier.{revokeApiKey,setState,update}`、`wechatShipping.retry`、`wholesale.{mixed,reprice,revise}`）。
- **Spring/Docker + MySQL 运维冒烟（`L4-Ops`）**：`tools/spring_mysql_smoke.py`（本地 9/9 通过）与 `tools/docker_smoke.py`（CI Run `47252009263` 硬化只读容器 `LIVE_MODE=true` 12/12 通过）。

### 2.6 维度五 & 六：前端行为测试与客户端契约测试（`L2`）
- **前端构建与静态门禁**：`oxlint --deny-warnings`（0 错 0 警）、`tsc -b && vite build`、`verify-fe-architecture.mjs`（125 模块 0 违规）、`test:mp-checkjs`（exit 0）。
- **Node 行为单测（`verification/js/*.test.mjs`，共 29 个文件）**：
  - `test:fe-all` 直接执行 24 个文件（**276 项**）+ `test:finance` 执行 4 个文件（**13 项**）= **28 文件 / 289 项全过**；
  - **⚠️ 孤儿测试（未接入 `package.json` / CI / `pre_pr_check.py`）**：`verification/js/fe-mp-ui-invoice-history-193-194.test.mjs`（实跑 **4/4 通过**），覆盖小程序状态徽章与发票历史脱敏，目前游离于所有自动化门禁之外。
- **客户端契约测试**：`node verification/js/client-verification.cjs`（6 模块 **46 项 `C001–C046` 全过**，使用真实客户端 JS + Mock `wx` 容器，属 **L2**）。

### 2.7 维度七：Playwright 浏览器 E2E（`L5(Web)`）
- **`verification/js/live-behavioral-e2e.cjs`（`B001–B011` 共 11 项，双模式全过）**：
  - 经 `SpringMySqlBrowserE2EIT`（`--spring-mysql`，**`L4 + L5(Web)`**）与 `--spawn`（`LocalServer + File`，`L3 + L5(Web)`）均在 `1c885b41` 实跑 **11/11 通过**；配套 `verification/js/probe-browser-run.py` 故障取证探针 3/3 通过。
  - **覆盖盲区**：仅涉及 30/80 写命令且部分前置走 API 造数；**缺**商家入驻/商品审核 UI、清仓整批/按件/议价转单、退货退款验货与仲裁、商家动态权限配置、代发门户完整录单发货与财务周期对账 UI E2E。
- **历史过时脚本（不可计入当前 L5）**：`verification/js/supplier-console-smoke.mjs`（硬编码本机路径、Mock 模式、未接入 CI，其证据 `docs/evidence/supplier-console/smoke-summary.json` 产于 2026-11-21 且无 SHA）。

### 2.8 维度八：微信小程序模拟器与真机证据
- **现状判定**：**自动化端到端 `L5 = 0`，真机与提审 `L6 = 0`**。
  - 15 个原生页面目前自动化验证止步于 **L2**（`test:mp-checkjs`、`C001–C046` Mock `wx`、`fe-miniprogram-catalog-ui.test.mjs`、WXML 正则检查）。
  - **补充说明**：在 `PINNED_SHA=1c885b41` 上，治理专项 `gov-miniapp` 在微信开发者工具模拟器完成过 **7 张渲染截图抽查**（`home`、`detail`、`detail_spec`、`checkout`、`orders`、`order_unpaid`、`order_paid`，覆盖 4 页 7 态，用于 WXSS 拆分回归；**未测 `wholesale`、`clearance`、`cart`、`account` 等其余 11 页**），**属于局部视觉抽查而非完整多角色业务操作 E2E**，且 `project.config.json` 仍为 `touristappid`，真实 `wx.login`/`wx.requestPayment`/真机联调均未执行。

### 2.9 维度九：数据库性能、迁移与恢复专项（严格隔离历史 SHA 证据）
- **`1c885b41` 当期有效证据**：`FlywayMySqlIT`、`PiiEncryptionAndBackupIT`（含加密备份/最小权限恢复校验）、`DashboardProjectionMySqlIT` & `DashboardQueryBenchmarkMySqlIT`、`CatalogProjectionRebuildIT` & `CatalogCutoverCounterexamplesIT`、`PickupCountIT`、`MultiInstanceJobCoordinationMySqlIT`、`JdbcContentionIT`（均已实跑通过），外加独立 CLI `backup_market.py` + `restore_verify.py` 闭环验证（见 [baseline-results.md](baseline-results.md)）。
- **仓库历史专项证据（全部产于旧 SHA，严禁冒充 `1c885b41` 结果，需按变更影响复验）**：

| 历史证据资产 | 原始 SHA / 日期 | 原验证内容 | 当前状态判定 |
|---|---|---|---|
| `docs/engineering/phase3-database-audit/*` | `fe5058d4`（2026-11-30） | MySQL 8.4/8.0 下 1万/10万/100万聚合 SQL 基准与 18 条运维恢复探针 | **历史证据**（后续新增 V5–V8 迁移与多轮改造，需增量复验） |
| `docs/engineering/phase3-database-audit/catalog-page/results.md` | `96251fbe`（2026-11-30） | 100 条目录首页批内复用基准 | **历史证据** |
| `docs/engineering/phase3-database-audit/ordering/result.json` | `534f43be`（2026-11-30） | 更新时间复合游标 8 项探针 | **历史证据** |
| `verification/probes/pickup-count/*`、`catalog-source-keys/*`、`probes/README.md` | `50986895` / `06549e0` / `888443e` 等 | 百万行自提计数、10 万挂牌 V5 来源索引、#78 迁包恢复 | **历史证据** |
| `docs/engineering/phase2-business-audit/README.md`、`ddd-r2-acceptance/acceptance.md` | `5c53df97` / `e25b22db` | 早期业务审计与 DDD R2 验收（Surefire 19–123） | **历史证据** |
| `docs/evidence/supplier-console/smoke-summary.json`、`docs/00-交付与验证报告.md`、`docs/实施验收报告-v2.1.md` | 无 SHA（旧快照 69 命令/13 小程序页） | 早期 Mock 冒烟与旧统计 | **过时历史快照，严禁当作当前状态** |

### 2.10 维度十：GitHub Actions Workflow 实际执行能力
- **`.github/workflows/quality-gate.yml`（`pull_request` / `push(main)` 无路径过滤全量触发）**：`ubuntu-latest` + 真实 `mysql:8.4` 服务容器，串联 `build_console` → `test:fe-all` → `verify.py` → 5 份生成物零漂移 → 全 9 套 Python 单测 → 可读性棘轮 → SQL `V*.sql` 应用 → `mvn -Pmysql-it clean verify`（Surefire 488 + Failsafe 74，0 skip）→ `client-verification` → `http_acceptance --spawn` → `live-behavioral-e2e --spawn` → `check_delivery` → `docker build` + `docker_smoke.py`（硬化 `LIVE_MODE=true` 12/12）。在 `PINNED_SHA=1c885b41` 上 **Run `47252009263` 全 21 步 `success`**。
- **`.github/workflows/pr-governance.yml`（`pull_request`）**：`git_policy.py check-pr`、`.githooks` LF/权限检查、7 套纯 Python 治理单测（其余 2 套由 `quality-gate.yml` 全覆盖）。

---

## 3. 生命周期 × 覆盖等级（`L0`–`L6`）全景映射表（`1c885b41`）

| 生命周期 / 端 | 子能力切片 | 最高覆盖等级 | `1c885b41` 有效证据 | 核心短板 |
|---|---|---|---|---|
| **A. 商家准入与经营** | 申请/审核/收款户唯一/卖家类型/商品审核下架 | **L4-DB / L3(File)** | `MerchantPayeeBackfillMySqlIT`、`Phase2Pr01ConcurrencyIT`、`CatalogProjectionRebuildIT`、`http_acceptance.py` | 缺 Spring+MySQL 完整 HTTP 准入→重提→停用→恢复全链与 Web UI E2E |
| **A. 商家准入与经营** | `resubmit`/`suspend`/`restore`/`storefront`/`member`、动态 `role.*` | **L2**（部分 `L4-DB`） | `CommandActorMatrixTest`、`CoreVerification`、`EvidencePublicationIT` | 不在 `http_acceptance.py`；缺 L4 全栈与 L5 |
| **B. 批发采购** | 多规格批加购、进货车原子扣减、改价二次确认、TX-00 回执与双 Tab 并发 | **L4(全栈) + L5(Web)** | `SpringMySqlBrowserE2EIT`(B001–B003/B010/B011)、`MySqlVerification`、`Phase2Pr02SnapshotIsolationIT` | 小程序仅 L2；混批多 SKU 门槛缺 Spring+MySQL 完整全链（且含 `F-LC-01`） |
| **C. 企业清仓** | `TAKE_ALL`/`PIECE` 建档直购与存量清仓返仓 | **L4-DB / L3(File)** | `Legacy*IT`(17 项)、`http_acceptance.py`(仅 `TAKE_ALL`) | 不在 `B001–B011`；`PIECE` 与 `clearance.revise` 缺 L3/L4 全栈 |
| **C. 企业清仓** | 清仓议价四步(`quotation.*`)与看货预约(`appointment.*`) | **L2** | `CommandActorMatrixTest`、`AppointmentReplyContractTest`、`CoreVerification`、`Round4(R410)` | **P0 空白**：无独立 MySQL 业务 IT、不在 `http_acceptance.py`、无 L5 |
| **D. 公司仓与门店自提** | 门店自提点、8 位码单步核查、部分核销、429 防爆破、快递与沙箱面单/轨迹 | **L4(全栈) + L5(Web, 沙箱)** | `SpringMySqlBrowserE2EIT`(B004/B009)、`PickupCountIT`、`WaybillIdempotencyIT`、`WechatSplitDeliveryIT` | 缺 MySQL 双操作员并发核销与并发防超发测试；`extendPickup` 仅 L2；真实物流 `L6 = 0` |
| **E. 供应商代发** | 建档/拆派/门户发货/ERP 回调/改单号/对账导出 | **L3(File) / L4-DB(局部) / L5(B007 CSV)** | `http_acceptance.py`、`MySqlVerification`、`SpringMySqlBrowserE2EIT`(B007 仅错态+CSV) | **P0 空白**：缺真实 Spring+MySQL 完整代发 HTTP 闭环与并发防超发；缺门户发货 L5 |
| **F. 支付与对账** | 对公水单核验(`verifyBank`)、微信支付/发货沙箱、周期对账 | **L4(全栈 B009) / L4-DB(`M017-M018`)** | `SpringMySqlBrowserE2EIT`(B009)、`Phase2Pr03PaymentFundsConcurrencyIT`、`MySqlVerification`、`WechatVerification`(42) | `claimBank`/`reverseLate`/`finance.reconcile` 缺 L3/L4 全栈 HTTP；**真实资金 L6 = 0** |
| **G. 售后与退款** | 仅退款(`REFUND_ONLY`)、部分退款、四眼复核 | **L4(全栈) + L5(Web B005)** | `SpringMySqlBrowserE2EIT`(B005)、`http_acceptance.py`、`Phase2Pr03PaymentFundsConcurrencyIT` | 退款取消/异常处理/重复并发在 Spring+MySQL HTTP 覆盖薄弱 |
| **G. 售后与退款** | 退货退款(`RETURN_REFUND`)、寄回、验货、争议仲裁、撤回、返仓 | **L4-DB(局部) / L2** | `ReturnShipmentDeadlineIT`、`HistoricalRefundSourceIT`、`Round4(R401–R406)` | **P0 空白**：整条 5 命令链不在 `http_acceptance.py` 与 `B001–B011` |
| **H. 发票与财务** | 抬头、开票、PDF 交付、退款待红冲、红冲登记、净额重开 | **L4(全栈) + L5(Web B005)** | `SpringMySqlBrowserE2EIT`(B005)、`InvoiceClaimConcurrencyIT`、`EvidencePublicationIT`、`http_acceptance.py` | 多轮退款重开、`reject`/`profileDelete` 缺 L4 全栈；真实数电税控 `L6 = 0` |
| **I. 系统治理与可靠性** | Flyway、21 类 PII 加密轮换、加密备份恢复、多实例租约、死锁重试、Docker 硬化 | **L4-DB / L4-Ops / L5(B010–B011)** | `FlywayMySqlIT`、`PiiEncryptionAndBackupIT`、`MultiInstanceJobCoordinationMySqlIT`、`JdbcContentionIT`、`docker_smoke.py` | **P0 空白**：缺真实 Spring Boot + MySQL 进程冷停止重启业务恢复闭环；`role.*`/`userStatus`/`deleteAccount` 缺 L3/L4 全栈 HTTP |
| **前端：Web 四工作区** | 买家商城 / 商家台 / 代发门户 / 平台后台 | **L5(仅 B001–B011) / L2** | `SpringMySqlBrowserE2EIT`(B001–B011)、`test:fe-all`(28 文件 289 项) | 非 B001–B011 的审核/清仓/售后仲裁/对账/权限/代发门户缺真后端 L5 E2E |
| **前端：微信小程序** | 15 个原生买家页面 | **L2**（+ 4 页 7 态模拟器静态渲染抽查） | `test:mp-checkjs`、`C001–C046`、`fe-miniprogram-catalog-ui.test.mjs` | **15 页全站缺 L5 端到端操作证据**；孤儿测试 `fe-mp-ui-invoice-history-193-194.test.mjs`(4 项) 未入 CI；正式 AppID/真机 `L6 = 0` |
| **vNext 候选能力** | 企业采购组织、小数计量、跨店自动拆单、区域运费、二清分账 | **L0** | `docs/baseline/06..07`、`SDD-015/016` | **非首期试点缺失，不计入缺口** |

---

## 4. 重复覆盖与真实空白清单（指导 Phase 4.1 精准补短板）

### 4.1 已有重复覆盖（Phase 4.1 不得重复造轮子）
1. 离线 Java 225 项（Core 173 + WeChat 42 + Round4 10）在 CI 中由 `tools/verify.py` 与 Surefire `OfflineVerificationTest` 各执行 1 遍。
2. Playwright B001–B011 在 CI 中由 `SpringMySqlBrowserE2EIT`（Spring+MySQL）与 `--spawn`（LocalServer+File）各执行 1 遍。
3. Spring+MySQL 运维冒烟存在 `SpringMySqlSmokeIT` 与 `tools/spring_mysql_smoke.py` 两套近似入口。
4. 80 命令基础静态入参/角色表已有 `CommandActorMatrixTest`（784 观测点）全覆。**Phase 4.1 严禁堆砌重复单测，必须直奔下方 L4 全栈真实空白。**

### 4.2 真实覆盖空白清单（按优先级排序）
- **P0 级空白（Phase 4.1 必须首批补齐）**：
  1. **5 条核心业务链缺失真实 `Spring Boot + MySQL + HTTP`（L4 全栈）闭环**：链 A（入驻→驳回重提→动态 RBAC 撤权→发布修订重审→暂停恢复）、链 C（清仓整批/按件→议价四步转单→退货返仓再审）、链 E（供应商代发混装拆派→门户/ERP 并发发货→脱敏/撤权/密钥吊销→对账导出）、链 F（对公驳回重传/`claimBank`/迟到款 `reverseLate`/HTTP `finance.reconcile`）、链 G（`RETURN_REFUND`→寄回→验货拒收→争议双仲裁→退款→`refund.cancel`+`Finding-G1` 回归）。
  2. **45/80 写命令从未经过真实 HTTP 进程验收**，`QuotationCases` 与 `AppointmentCases` 无独立 MySQL 业务 IT。
  3. **真实 `Spring Boot + MySQL` 进程冷停止再重启恢复空白**（现有重启测试仅跑在 `LocalServer + File`）。
  4. **高风险 MySQL 并发空白**：双门店员并发核销同自提码、双员工并发 `shipment.create` 防超发、`invoice.issue` vs `aftersales.open`/`refund.confirm` 并发锁序、双管理员并发互解绑。
- **P1 级空白（工程门禁卫生与 Phase 4.2 端到端准备）**：
  5. **5 个核心 MySQL `*IT.java` 使用 `Assumptions.assumeTrue`**：虽在本地 8.0.31 与 CI 8.4 实跑均 0 skip，但在缺变量环境会静默跳过，需与其余 23 个 fail-fast IT 统一策略。
  6. **1 个孤儿测试未接入 CI**：`verification/js/fe-mp-ui-invoice-history-193-194.test.mjs`（实跑 4/4 PASS）未挂载到 `package.json`/`quality-gate.yml`/`pre_pr_check.py`。
  7. **微信小程序全站 15 页零自动化 L5 E2E**，Web 端非 B001–B011 管理台页面缺真后端 L5 E2E。
  8. **历史数据库性能/恢复专项均产于旧 SHA（`fe5058d4` 等）**，且缺乏生产级 binlog PITR 恢复链与 `FIND-DEF-04` 四处读路径代表体量压测（Phase 4.3）。
- **L6 级空白（非工程可自证，待业务拍板与真实渠道接入）**：
  9. 真实微信普通商户号 0.01 元实付/回调/退款/发货上传、正式微信小程序 AppID 提审与真机联调、真实公司对公账户配置与实盘流水核验、真实物流轨迹/面单承运商接入、生产主机/托管 MySQL 8.4 部署与业务方 UAT 签收。

---

## 5. `FINAL_MAIN_SHA = 8687e1f7` 治理收官后测试覆盖增量对比（严格独立于 `1c885b41` 基线）

> 上文第 1–4 节完整保留 `PINNED_SHA = 1c885b41` 盘点基准。截至治理收官提交 **`8687e1f7b06d28f7ecfb58db6ed6f55e7ee01a80`**（PR `#308`，`1c885b41..8687e1f7` 共 86 个合并提交），各层自动化测试资产增长与残余空白复核如下（实测明细见 [baseline-results.md](./baseline-results.md) §6.3）：

| 验证维度 | `1c885b41` 基线 | `8687e1f7` 实测 | 增量变化与覆盖等级判定 |
|---|---:|---:|---|
| **Surefire 单元 / 架构 / 契约** | 89 文件 / 90 套件 / `488/0/0/0` | **115 文件 / 116 套件 / `564/0/0/0`** | **+26 文件 / +76 用例**（新增行为锁定与 `AccountDeletionRefundObligationTest`、`ResponseShapeRecordProjectionTest` 等特征回归测试，属 L2 增强） |
| **Failsafe 真实 MySQL `*IT.java`** | 28 类 / `74/0/0/0` | **29 类 / `75/0/0/0`** | **+1 真 MySQL IT**（`CheckoutSharedStockIdReservationIT`，L4-DB 闭环 `F-LC-07`）；5 个 `Assumptions.assumeTrue` IT 仍在（本地与 CI 均 0 skip，`FIND-GATE-01` 仍 `OPEN`） |
| **前端架构门禁 + `test:fe-all`** | 125 模块 / `289/289` | **254 模块 / `466/466`** | **+129 模块 / +177 行为与 RED→GREEN 单测**（覆盖 14 项 Web 与 3 项小程序独立修复，属 L2 增强）；孤儿测试 `fe-mp-ui-invoice-history-193-194.test.mjs`（4/4）仍未接入 CI（`FIND-GATE-02` 仍 `OPEN`） |
| **Python 治理与脚本单测** | 9 文件 / `64/64` | **10 文件 / `68/68`** | **+4 项**（`test_seed_demo_idempotency.py` 闭环 `FIND-SEED-01`） |
| **交付总门禁 `check_delivery.py`** | `185/0` | **`194/0`** | **+9 项**；远端 `main@8687e1f7` Run `47303238471` 21/21 `SUCCESS` |
| **核心结构性空白（L4 全栈 / L5 小程序 / L6 外部渠道）** | `http_acceptance` 35/80（File）、5 条链缺 L4 全栈、小程序 L5=0、L6=0 | **核心结构性空白未消除**（注：并行治理轨道对结算/详情/订单/售后重构补充了模拟器前后截图对比，但非 15 页全链自动化 L5 E2E） | 仍需按 [phase4.1-execution-plan.md](./phase4.1-execution-plan.md) 推进 Phase 4.1（44 用例 + `WP-P0-09`）、Phase 4.2 与 L6 门禁 |
