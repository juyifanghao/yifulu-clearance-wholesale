> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../README.md)。

# 架构治理与复杂度优化（Architecture Governance）

> 分支：`refactor/arch-governance-v2`
> 基线：**初始 `origin/main@9707e11`（PR #102），PR 前已同步合并 `origin/main@3d659e6`（PR #103～#111）**——包含 DDD 重构（#65–#96）、Phase-2 业务修复 PR-BIZ-01～05（#98–#103）与 Phase-3 数据库/查询加固（#104–#111）。
> 本文档集是工程整改的单一入口，不替代 PRD/SDD/OpenAPI 的业务权威性。

## 0. 基线更正记录（重要）

第一次尝试的 worktree `arch-governance` 基于本地 `main@750b967`（PR #64），而 `origin/main` 已领先 **38 个提交**。该 worktree 上的 4 个提交与全部结论基于过期代码，**不得合并**；仅作为“过期基线”的证据保留。

本目录初始分析锚定到 `origin/main@9707e11`，交付前已合并最新 `origin/main@3d659e6`。任何新增结论必须先执行 `git rev-parse HEAD` 确认基线。

## 1. 目标

在不改变既有业务规则、公共接口契约与数据库兼容性的前提下，逐步逼近“已知全部业务约束时最合理”的代码架构：

1. 每类业务事实只有**一个权威来源**。
2. 语义相同的实现**合并**；有真实业务差异的保留并显式命名。
3. 复杂逻辑封装在**简洁稳定的接口**后，调用方不重复推导。
4. 模块职责、数据所有权、依赖方向**可自动检查**。
5. 一次业务变更涉及的**文件数与影响面**尽可能小。
6. 确认失效的代码、历史补丁、无价值抽象被**有证据地清理**。
7. 架构规范沉淀为**自动化门禁**。

## 2. 不可逾越的红线

来自 `AGENTS.md` 与 `docs/product/00-产品现状与规划.md`：

- 服务端是计价权威；金额一律分，数量整数，历史快照与退款守恒不可破坏。
- 一单一卖家、一单一场景、单一合法收款路径；禁止跨卖家静默拆单。
- `Actor` 只来自认证会话；成员/资源归属/状态每次按权威聚合复核。
- 本地库存 / WMS / 供应商库存是不同权威；不得重复预占，不得把 UNKNOWN 当成功。
- 外部支付请求、银行水单、发货、验收、结算资格、实际打款是不同事实。
- 不支持的场景必须显式拒绝或禁用，不得伪造成功。
- 只增不改已应用迁移；保留审计与历史迁移数据。

## 3. 方法与可执行门禁

高风险改动需先证伪反例并补齐负向/并发/恢复证据；当前生效的自动化门禁统一收口于可执行代码（`tools/pre_pr_check.py`、`tools/check_delivery.py`、`tools/check_readability_ratchet.py`、`market-app/src/test/.../*ArchitectureTest.java` 与 `clients/admin-web/scripts/verify-fe-architecture.mjs`）。

## 4. 证据等级（不得互相冒充）

`已编码` / `已编译` / `单元或行为测试通过` / `Mock 协议通过` / `真实 File 存储通过` / `真实 MySQL 通过` / `浏览器或小程序通过` / `真实外部渠道通过` / `已合并` / `已部署` / `业务验收`。

## 5. 文档索引

| 文档 | 内容 |
|---|---|
| [01-current-architecture.md](01-current-architecture.md) | 现状架构地图（DDD 包结构、依赖、持久化、关键链路、验证体系） |
| [02-problem-inventory.md](02-problem-inventory.md) | 在 `9707e11` 上重新核验的问题清单 |
| [03-target-architecture.md](03-target-architecture.md) | 目标架构与判定标准 |
| [04-roadmap.md](04-roadmap.md) | 按收益/风险/成本/依赖排序的整改路线 |
| [05-execution-log.md](05-execution-log.md) | 每批整改的范围、证据、回滚、剩余风险（自动化防回归规则已统一由可执行门禁代码承载） |

## 6. 编号约定

- `GOV-xx`：治理项；`GUARD-xx`：自动门禁；`BATCH-xx`：一次可独立验证的整改提交。
- 证据格式：`path:line` 或 commit SHA；行为附命令与结果。
