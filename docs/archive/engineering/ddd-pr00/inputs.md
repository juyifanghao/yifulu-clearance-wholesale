> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# 基线资料和验证入口

资料与章节用于定位证据，验收结果单列在审计报告。

| 文件 | 内容定位 |
|---|---|
| [quality-gate.yml](../../../.github/workflows/quality-gate.yml) | Checkout, Set up Java 17, Set up Node.js, Set up Python |
| [AGENTS.md](../../../AGENTS.md) | B2B repository agent rules, Read before nontrivial changes, When to use the local skill, Business invariants outrank slice shortcuts |
| [V1__market_aggregate_store.sql](../../../db/migration/V1__market_aggregate_store.sql) | aggregate_snapshot, unique_claim, market_schema_history |
| [V2__catalog_search_projection.sql](../../../db/migration/V2__catalog_search_projection.sql) | catalog_projection |
| [V3__aggregate_payload_schema_version.sql](../../../db/migration/V3__aggregate_payload_schema_version.sql) | aggregate_snapshot |
| [V4__aggregate_updated_at_index.sql](../../../db/migration/V4__aggregate_updated_at_index.sql) | aggregate_snapshot, aggregate_snapshot, aggregate_snapshot, aggregate_snapshot, aggregate_snapshot |
| [command-registry.json](../../../docs/api/command-registry.json) | aftersales.dispute, aftersales.inspect, aftersales.open, aftersales.return, aftersales.review |
| [openapi-p0-vnext-proposal.json](../../../docs/api/openapi-p0-vnext-proposal.json) | openapi, info, servers, security, tags |
| [openapi.json](../../../docs/api/openapi.json) | components, info, openapi, paths, security |
| [README.md](../../../docs/api/README.md) | API 契约, 核心步骤, 常用非命令端点与扩展能力, 通用协议约束 |
| [01-易富路双板块产品PRD-v1.0.md](../../../docs/baseline/01-易富路双板块产品PRD-v1.0.md) | 易富路独立交易平台｜企业清仓 + 批发市场 产品需求文档（PRD）v1.0, 0. 一页摘要与决策基线, 1. 产品目标、成功指标与非目标, 2. 用户、参与方与术语 |
| [02-易富路双板块四色建模与DDD领域模型-v1.0.md](../../../docs/baseline/02-易富路双板块四色建模与DDD领域模型-v1.0.md) | 易富路独立交易平台｜四色建模（事件风暴）与 DDD 领域模型 v1.0, 1. 模型边界与统一语言, 2. 四色建模图例, 3. 商家入驻、清仓/批发发布与平台审核（流程一） |
| [03-业务决策台账与评审签收清单.md](../../../docs/baseline/03-业务决策台账与评审签收清单.md) | 易富路双板块｜业务决策台账与 PRD/四色模型评审清单, 1. 会议要达成什么, 2. 已对齐的硬约束, 3. 拟议决策（需业务方批准） |
| [04-v2.1-to-b2b-p0-delta-migration.md](../../../docs/baseline/04-v2.1-to-b2b-p0-delta-migration.md) | v2.1 → 综合 B2B P0：业务差异与迁移基线（已确认事项汇总）, 1. 基线优先级, 2. 已确认：产品与组织（POS / ORG）, 3. 已确认：采购车 / 精确计量（CART / UNIT） |
| [05-b2b-p0-implementation-migration-plan.md](../../../docs/baseline/05-b2b-p0-implementation-migration-plan.md) | 综合 B2B P0：v2.1 增量迁移实施计划（研发执行基线草案）, 0. 迁移战略与验收口径, 1. 分批 PR 交付路线, 2. 核心数据演进优先级 |
| [06-b2b-p0-prd-vnext-dev-baseline.md](../../../docs/baseline/06-b2b-p0-prd-vnext-dev-baseline.md) | 综合 B2B 批发与企业清仓平台 · P0 正式研发需求基线（vNext）, 1. 产品定位及交付边界（已冻结）, 2. 统一身份与业务授权（已冻结 POS / ORG）, 3. 商品、SKU、Offer、清仓与计量（已冻结） |
| [07-pr00-requirements-interfaces-domain-acceptance-matrix.md](../../../docs/baseline/07-pr00-requirements-interfaces-domain-acceptance-matrix.md) | PR-00｜需求 → SDD → API → 领域 → 验收追踪矩阵（vNext 设计版）, 1. 需求与契约对照, 2. 新旧 API 兼容说明, 3. 存储设计与迁移验收入口 |
| [HANDOFF.md](../../../docs/HANDOFF.md) | 工程接手手册, 0. 产品范围与文档入口先看这里, 1. 权威入口, 2. 五分钟运行 |
| [00-产品现状与规划.md](../../../docs/product/00-产品现状与规划.md) | 产品现状、方向判断与下一步规划, 1. 先说结论, 1.1 最新已知业务输入（待老板正式签收）, 2. 代码事实、验证边界与待确认事项 |
| [01-老板需求确认清单.md](../../../docs/product/01-老板需求确认清单.md) | 老板需求确认清单, 1. 最关键的 5 个问题, 补充：平台目标, 2. 影响产品形态的问题 |
| [02-第一阶段试点方案草案.md](../../../docs/product/02-第一阶段试点方案草案.md) | 第一阶段试点方案（草案）, 1. 已知业务输入（均为用户转述，待老板签收）, 2. 三种模式的拆解与现状评估, 3. 试点定位（建议向老板汇报口径） |
| [03-落地执行计划与情景预案.md](../../../docs/product/03-落地执行计划与情景预案.md) | 落地执行计划与情景预案（2026-11-26 → 2027-04-30）, 0. 一页纸总览, 1. 不可谈判的约束, 2. 决策维度全集 |
| [README.md](../../../docs/README.md) | 文档总索引与权威层级（`docs/`）, 一、快速导航：按角色从这里开始, 二、文档权威层级全景, 三、常用术语防混淆对照 |
| [README.md](../../../docs/sdd/README.md) | SDD 目录与执行顺序 |
| [SDD-000-系统边界与独立三端.md](../../../docs/sdd/SDD-000-系统边界与独立三端.md) | SDD-000｜系统边界与独立三端, 1. 用例目标与入口, 2. 发起者、权限与前置条件, 3. 命令、参数及页面契约 |
| [SDD-001-用户商家权限与准入.md](../../../docs/sdd/SDD-001-用户商家权限与准入.md) | SDD-001｜用户商家权限与准入, 1. 用例目标与入口, 2. 发起者、权限与前置条件, 3. 命令、参数及页面契约 |
| [SDD-002-清仓批次披露与发布审核.md](../../../docs/sdd/SDD-002-清仓批次披露与发布审核.md) | SDD-002｜清仓批次披露与发布审核, 1. 用例目标与入口, 2. 发起者、权限与前置条件, 3. 命令、参数及页面契约 |
| [SDD-003-整批按件成交与清仓议价.md](../../../docs/sdd/SDD-003-整批按件成交与清仓议价.md) | SDD-003｜整批按件成交与清仓议价, 1. 用例目标与入口, 2. 发起者、权限与前置条件, 3. 命令、参数及页面契约 |
| [SDD-004-批发SKU与价规.md](../../../docs/sdd/SDD-004-批发SKU与价规.md) | SDD-004｜批发SKU与价规, 1. 用例目标与入口, 2. 发起者、权限与前置条件, 3. 命令、参数及页面契约 |
| [SDD-005-进货车混批与结算预览.md](../../../docs/sdd/SDD-005-进货车混批与结算预览.md) | SDD-005｜进货车混批与结算预览, 1. 用例目标与入口, 2. 发起者、权限与前置条件, 3. 命令、参数及页面契约 |
| [SDD-006-交易订单库存与幂等.md](../../../docs/sdd/SDD-006-交易订单库存与幂等.md) | SDD-006｜交易订单库存与幂等, 1. 用例目标与入口, 2. 发起者、权限与前置条件, 3. 命令、参数及页面契约 |
| [SDD-007-支付凭证退款与微信候选接入.md](../../../docs/sdd/SDD-007-支付凭证退款与微信候选接入.md) | SDD-007｜支付凭证退款与微信候选接入, 1. 用例目标与入口, 2. 发起者、权限与前置条件, 3. 命令、参数及页面契约 |
| [SDD-008-发货自提与累计收货.md](../../../docs/sdd/SDD-008-发货自提与累计收货.md) | SDD-008｜发货自提与累计收货, 1. 用例目标与入口, 2. 发起者、权限与前置条件, 3. 命令、参数及页面契约 |
| [SDD-009-售后申诉与退款额度.md](../../../docs/sdd/SDD-009-售后申诉与退款额度.md) | SDD-009｜售后申诉与退款额度, 1. 用例目标与入口, 2. 发起者、权限与前置条件, 3. 命令、参数及页面契约 |
| [SDD-010-平台治理证据消息与对账.md](../../../docs/sdd/SDD-010-平台治理证据消息与对账.md) | SDD-010｜平台治理证据消息与对账, 1. 用例目标与入口, 2. 发起者、权限与前置条件, 3. 命令、参数及页面契约 |
| [SDD-011-独立微信买家小程序.md](../../../docs/sdd/SDD-011-独立微信买家小程序.md) | SDD-011｜独立微信买家小程序, 1. 用例目标与入口, 2. 发起者、权限与前置条件, 3. 命令、参数及页面契约 |
| [SDD-012-商家平台Web操作台.md](../../../docs/sdd/SDD-012-商家平台Web操作台.md) | SDD-012｜商家平台Web操作台, 1. 用例目标与入口, 2. 发起者、权限与前置条件, 3. 命令、参数及页面契约 |
| [SDD-013-部署验证回滚及上线门槛.md](../../../docs/sdd/SDD-013-部署验证回滚及上线门槛.md) | SDD-013｜部署验证回滚及上线门槛, 1. 用例目标与入口, 2. 发起者、权限与前置条件, 3. 命令、参数及页面契约 |
| [SDD-014-动态RBAC与数据作用域-实施版.md](../../../docs/sdd/SDD-014-动态RBAC与数据作用域-实施版.md) | SDD-014｜动态 RBAC 与数据作用域（实施版）, 1. 目标, 2. 不变量, 3. 权限目录 |
| [SDD-015-综合B2B领域边界与数据迁移-vNext.md](../../../docs/sdd/SDD-015-综合B2B领域边界与数据迁移-vNext.md) | SDD-015｜综合 B2B P0 领域边界、交易主数据与数据迁移（PR-00 设计稿）, 1. 分层与上下文（延续七 Maven 模块）, 2. 模型定义与关键字段（**建议模型，不等于已创建类/表**）, 3. 领域一致性与跨域事件 |
| [SDD-016-P0付款验收结算与费用契约-vNext.md](../../../docs/sdd/SDD-016-P0付款验收结算与费用契约-vNext.md) | SDD-016｜P0 付款、有效验收、结算及费用策略（PR-00 设计稿）, 1. 三条必须分开的事实流, 2. 典型状态流与处理边界, 3. 接口与数值契约建议 |
| [traceability.json](../../../docs/traceability.json) | 15 entries |
| [AccountDeletionConcurrencyIT.java](../../../market-app/src/test/java/com/yifulu/market/AccountDeletionConcurrencyIT.java) | accountDeletionSerializesCleanlyWithAllObligationPathsAndMultiBuyerCheckout, awaitInnoDbRowLockWait, awaitLatch, recreateDatabase, dropDatabaseQuietly |
| [MarketApplicationTests.java](../../../market-app/src/test/java/com/yifulu/market/app/spring/MarketApplicationTests.java) | registerProperties, healthActuatorProbesConsoleHeadersAndJobRunnerWechatShippingSweep, preBodyReadUploadAuthRejectsInvalidBearerBeforeReadingLargeBodyAndEnforces413OnNonUpload, reconcilePreBodyAuthBlocksUnauthAndBuyerAndAllows5000RowFinancePost |
| [ArchitectureTest.java](../../../market-app/src/test/java/com/yifulu/market/ArchitectureTest.java) |  |
| [FlywayMySqlIT.java](../../../market-app/src/test/java/com/yifulu/market/FlywayMySqlIT.java) | flywayColdStartBaselineAdoptionV2UpgradeIdempotentV3AndForeignDbGuard, recreateDatabase, dropDatabaseQuietly, executeClasspathSql |
| [MySqlIT.java](../../../market-app/src/test/java/com/yifulu/market/MySqlIT.java) | persistentTransactions |
| [OfflineVerificationTest.java](../../../market-app/src/test/java/com/yifulu/market/OfflineVerificationTest.java) | domainCasesAndCrypto |
| [PiiEncryptionAndBackupIT.java](../../../market-app/src/test/java/com/yifulu/market/PiiEncryptionAndBackupIT.java) | mysqlEnvelopeEncryptionAllCopiesKeyRotationCasAndEncryptedBackupRestore, assertRestoreRejected, writeOctal, writeZipEntry, recreateDatabase |
| [SpringMySqlBrowserE2EIT.java](../../../market-app/src/test/java/com/yifulu/market/SpringMySqlBrowserE2EIT.java) | fullStackSpringFatJarMySqlAndHeadlessChromeBehavioralE2E |
| [SpringMySqlSmokeIT.java](../../../market-app/src/test/java/com/yifulu/market/SpringMySqlSmokeIT.java) | fatJarColdStartFlywayActuatorStructuredLogsAndAdminSessionOnRealMySql |
| [ApiSchemaExporter.java](../../../verification/java/com/yifulu/market/verification/ApiSchemaExporter.java) | main |
| [CoreVerification.java](../../../verification/java/com/yifulu/market/verification/CoreVerification.java) | add, makeSelfOperated, close, eq, yes |
| [MySqlVerification.java](../../../verification/java/com/yifulu/market/verification/MySqlVerification.java) | main |
| [Round4TradeAuthVerification.java](../../../verification/java/com/yifulu/market/verification/Round4TradeAuthVerification.java) | r4Check, r4Test, close, save, claim |
| [WechatVerification.java](../../../verification/java/com/yifulu/market/verification/WechatVerification.java) | close, wechatUser, refusesStartup, deleteTree, withRuntime |
| [client-verification.cjs](../../../verification/js/client-verification.cjs) | listWebDirFiles(relDir) {, readWebBundle(entryRel, subDirRel) {, loadModule(relPath, customRequire, extraGlobals = {}) {, mockApi(wxOverrides = {}) { |
| [live-behavioral-e2e.cjs](../../../verification/js/live-behavioral-e2e.cjs) | loadPlaywright() {, resolveChromeExecutable() {, findFreePort() {, newestMtimeMs(dir, extFilter) { |
| [supplier-console-smoke.mjs](../../../verification/js/supplier-console-smoke.mjs) |  |
