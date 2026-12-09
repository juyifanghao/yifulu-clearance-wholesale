# 易富路 B2B 平台权威文档总索引（`docs/`）

> 更新：2026-12-09｜代码基准：`main@287b8528`（阶段 0 / 2 / 4 / 5 / 6 核心能力及 PR #407 四阶段减法重构已合入主干）
>
> **阅读原则**：本仓库已将原近百份分散文档收敛为 **15 份核心权威文档**（另加受自动化门禁锁定的 `docs/api/` 导出契约与 `docs/sdd/SDD-000`～`016` 专项规范）。所有历史阶段快照、早期草案、审计与复盘文档均已统一加注 `历史快照 / 已归档` 标头并迁入 [docs/archive/](archive/README.md)，**零审计历史被删除**。如归档文档与当前权威文档或源码冲突，一律以**本页列出的权威文档 + 实时源码与 OpenAPI 导出**为准。

---

## 一、快速导航：按角色从这里开始

| 我想做什么 | 先看这 1～2 份权威文档 |
|---|---|
| **了解项目当前阶段、边界、未拍板事项与试点路线** | [产品现状与规划](product/00-产品现状与规划.md) → [第一阶段试点方案草案](product/02-第一阶段试点方案草案.md) |
| **给老板演示并推进 D1–D9 业务拍板** | [混合 B2B 双板块演示手册](演示手册-混合B2B双板块.md) + [老板需求确认清单](product/01-老板需求确认清单.md) |
| **理解阶段 2 后端七模块与 61 表 `mysql-v2` 关系型架构** | [阶段 2 后端关系型架构](architecture/01-backend-relational-v2.md) + [db/migration-v2/README.md](../db/migration-v2/README.md) |
| **理解阶段 4 前端设计变量体系与 W4 零漂移视觉基线** | [阶段 4 前端与设计变量架构](architecture/02-frontend-design-tokens.md) + [仓库总览](../README.md) |
| **查看阶段 0 可执行规格、Core 4 门禁与 W6 压测基线** | [阶段 0 规格、门禁与 W6 性能基线](architecture/03-specs-gates-and-performance.md) |
| **查真实已上线的 HTTP 接口与写命令契约** | [API 契约说明](api/README.md) + [openapi.json](api/openapi.json) + [command-registry.json](api/command-registry.json) |
| **准备阿里云生产部署、微信支付上线或应急值班运维** | [阶段 5 阿里云生产化部署架构](operations/01-aliyun-production-deployment.md) + [运维值班、备份恢复与验证手册](operations/02-runbook-and-verification.md) + [微信接入与资金边界](微信接入与资金边界.md) |

---

## 二、15 份核心权威文档全景（Single Source of Truth）

### 1. 总览与产品业务（4 份）

| # | 文档 | 职责与当前状态 |
|---:|---|---|
| 1 | [docs/README.md](README.md) | **唯一文档权威总入口**与归档导航（本文档） |
| 2 | [product/00-产品现状与规划.md](product/00-产品现状与规划.md) | 产品方向、真实代码能力盘点、阶段 0/2/4/5/6 现状与验证边界（尚未由老板书面签收） |
| 3 | [product/01-老板需求确认清单.md](product/01-老板需求确认清单.md) | 老板拍板会待确认问题（Q1–Q5、P1–P9），结论须记确认人与日期 |
| 4 | [product/02-第一阶段试点方案草案.md](product/02-第一阶段试点方案草案.md) | 公司自营试点（Mode-A）范围拆解与决策台账（D1–D9） |

### 2. 架构、规格与性能基线（3 份）

| # | 文档 | 职责与当前状态 |
|---:|---|---|
| 5 | [architecture/01-backend-relational-v2.md](architecture/01-backend-relational-v2.md) | **阶段 2 后端权威架构**：七模块 ArchUnit 边界、61 表 `mysql-v2`（`db/migration-v2/V1..V5`）、5 个 DDD 子域持久化适配器与 O(1) `AggregateAdapterRegistry`、原生 Spring MVC 6 个 `@RestController`、官方 SDK（Jackson / AWS SDK v2 S3 / `wechatpay-java`）、字段级加密与两阶段命令内核 |
| 6 | [architecture/02-frontend-design-tokens.md](architecture/02-frontend-design-tokens.md) | **阶段 4 前端权威架构**：四角色 Web SPA（`react-router-dom@7.18.7` + `@tanstack/react-query@5.108.7`，零离线 Mock）与 15 页小程序、三层设计变量（`00-design-tokens.css`）0 硬编码门禁与 W4 112 张跨端零漂移视觉基线 |
| 7 | [architecture/03-specs-gates-and-performance.md](architecture/03-specs-gates-and-performance.md) | **阶段 0 规格与 Core 4 门禁基线**：语义符号锚定 38 聚合状态机/20 条守恒公式、全量 HTTP 权限矩阵、3 个 TLA+ 协议模型、CI Core 4 Gates 门禁矩阵与 W6 10k/100k 真库压测对比 |

### 3. 生产化部署、支付边界与运维演练（4 份）

| # | 文档 | 职责与当前状态 |
|---:|---|---|
| 8 | [operations/01-aliyun-production-deployment.md](operations/01-aliyun-production-deployment.md) | **阶段 5 阿里云部署架构**：根目录唯一生产编排 `compose.prod.yaml`（`STORE_BACKEND=mysql-v2`、`PII_BLIND_INDEX_KEY`）、RDS MySQL 8.0/8.4、OSS 公私双桶（官方 AWS SDK v2 S3）、微信支付 APIv3（官方 `wechatpay-java`）、`deploy/` 加固模板与生产启动 Fail-Fast 安全核查 |
| 9 | [operations/02-runbook-and-verification.md](operations/02-runbook-and-verification.md) | **运维与验证手册**：巡检指标、`compose.prod.yaml` 发布回滚 SOP、PII `k1 -> k2` 在线轮换、加密备份恢复演练、Maven / Core 4 Gates 标准校验命令与诚实证据分级准则 |
| 10 | [微信接入与资金边界.md](微信接入与资金边界.md) | 微信登录、APIv3 直连/服务商配置、密钥隔离、模拟器护栏与非收付通资金红线 |
| 11 | [演示手册-混合B2B双板块.md](演示手册-混合B2B双板块.md) | `python tools/run_demo.py` 一键演示与四端分幕脚本（由 `tools/run_demo.py` 直接引用） |

### 4. 核心领域基线与 SDD 索引（4 份）

| # | 文档 | 职责与当前状态 |
|---:|---|---|
| 12 | [01-产品PRD-v1.1-工程评审修订版.md](01-产品PRD-v1.1-工程评审修订版.md) | 当前业务内核对应的工程评审版 PRD v1.1（非老板书面签收文件） |
| 13 | [02-四色建模与DDD确认-v1.1.md](02-四色建模与DDD确认-v1.1.md) | 四条业务链路（配合 `docs/diagrams/01`～`04.mmd`）、聚合状态、事务边界与不变量 |
| 14 | [04-需求实现验收追踪矩阵.md](04-需求实现验收追踪矩阵.md) | FR/AC → SDD → 代码 → 验证状态追踪表（显式保留外部待验缺口） |
| 15 | [sdd/README.md](sdd/README.md) | SDD 专项工程契约总索引（导航下述门禁锁定的 17 份 SDD 规范） |

---

## 三、机器门禁锁定的契约与专项规范（原位保留）

以下两类目录由仓库自动化脚本与 CI 门禁强制校验路径与计数，保持原位不动：

- **自动导出 API 契约（`docs/api/`）**：[api/README.md](api/README.md)、[api/openapi.json](api/openapi.json)、[api/command-registry.json](api/command-registry.json)、[api/baseline.json](api/baseline.json)、[api/read-visibility.md](api/read-visibility.md)、[api/request-contracts.md](api/request-contracts.md)、[api/apifox-governance.md](api/apifox-governance.md)。由 Maven `OpenApiExportRunnerTest` 从实时 Java 路由与 DTO 自动导出并核验（当前 **80 个写命令 / 117 条路径 / 170 个 Schema**），禁止手工编辑生成 JSON/CSV。
- **专项系统设计文档（`docs/sdd/SDD-000`～`SDD-016`）**：共 17 份连续编号规范（`tools/check_delivery.py` 与 `tools/generate_baseline.py` 强制校验数量与编号连续性）。其中 `SDD-000`～`014` 为现行核心工程契约；[SDD-015](sdd/SDD-015-综合B2B领域边界与数据迁移-vNext.md) 与 [SDD-016](sdd/SDD-016-P0付款验收结算与费用契约-vNext.md) 为未签收的综合 B2B 长期候选设计稿，禁止擅自实现。
- **只读引用保留的 vNext 候选设计（`docs/baseline/06`～`07`）**：[06-b2b-p0-prd-vnext-dev-baseline.md](baseline/06-b2b-p0-prd-vnext-dev-baseline.md) 与 [07-pr00-requirements-interfaces-domain-acceptance-matrix.md](baseline/07-pr00-requirements-interfaces-domain-acceptance-matrix.md) 因只读目录 `docs/api/README.md` 存在直接相对链接而原位保留，已在顶部明确标注 `历史快照 / 长期候选未签收`。

---

## 四、历史快照归档导航（`docs/archive/`）

共 **64** 份历史阶段文档已通过 `git mv` 完整归档至 [docs/archive/](archive/README.md)（零删除，统一加注 `历史快照 / 已归档` 声明）：

| 归档分类 | 位置 | 涵盖内容 |
|---|---|---|
| 里程碑与早期报告 | `docs/archive/milestones/`（7 份） | v2.0/v2.1 交付与验收报告、验收手册、2026-11-18 基线审计快照、早期商家台 S01–S05 报告、变更与资产处置记录 |
| 历史排期草案 | `docs/archive/product/`（1 份） | 2026-11-26 初版落地执行计划与情景预案草案 |
| 早期 v1.0 与候选 vNext 基线 | `docs/archive/baseline/`（5 份） | v1.0 PRD/四色模型/决策台账及 vNext 差异与迁移草案（`06`/`07` 因 `docs/api/README.md` 引用原位标注留存） |
| 早期工程评审 | `docs/archive/review/`（2 份） | 2026-11-18 PRD/模型评审闭环与首轮实现后回归复审 |
| 旧架构治理盘点 | `docs/archive/arch-governance/`（6 份） | `refactor/arch-governance-v2`（`9707e11`/`3d659e6`）架构治理档案 |
| 历史工程审计与 ADR | `docs/archive/engineering/`（43 份） | V1 时期 6 份 ADR、DDD PR-00/R2 验收与命名审计、早期 Phase 2/3/4 专项审计、事务诊断、可读性治理台账与 `2026-11-30` 返工复盘 |

---

## 五、常用术语防混淆对照

| 易混称呼 | 权威对应 |
|---|---|
| 商家工作台（早期曾叫“供应商工作台 S01–S05”） | `/console/#merchant`，面向销售主体（`SELF_OPERATED` / `FACTORY` / `MERCHANT`） |
| 合作代发供应商门户 | `/console/#supplier`，面向自营一件代发合作厂（`Supplier`），脱敏隔离原始售价与非本厂订单 |
| 历史 V1 快照 vs 现行 `mysql-v2` | 早期整包快照存储运行时已下线，`db/migration/V1..V9` 仅作为历史锁定迁移档案冻结保留；现行唯一生产存储为 `STORE_BACKEND=mysql-v2`（`db/migration-v2/V1..V5`，61 张规范化关系表 + 字段级加密 + 盲索引） |
| `PR-00`～`PR-08` / vNext | 见 `docs/archive/baseline/04～05`、`docs/baseline/06～07` 及 `SDD-015`/`016`（长期候选综合 B2B 设计，未签收前禁止擅自实现） |
