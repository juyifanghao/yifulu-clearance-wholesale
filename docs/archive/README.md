# 历史文档归档索引（`docs/archive/`）

> **[历史快照 / 已归档]** 本目录下所有 Markdown 文档均为项目演进过程中的历史阶段记录、早期草案、审计快照与复盘留档，仅作审计追溯保留，**不再作为当前开发与运行权威依据**。
>
> 当前全部权威文档请从单一总入口查阅：[docs/README.md](../README.md)。

---

## 归档分类目录

| 归档目录 | 文件数 | 历史内容说明 |
|---|---:|---|
| `milestones/` | 7 | v2.0/v2.1 阶段性交付报告、验收手册、`基线审计报告-当前版`（2026-11-18 快照）、早期商家工作台 S01–S05 交付报告、v1.7 资产处置与 v2.1 变更记录 |
| `product/` | 1 | 2026-11-26 初版落地执行计划与情景预案草案 |
| `baseline/` | 5 | 2026-11-15 v1.0 早期 PRD/四色模型/评审台账，以及 vNext 差异/迁移草案（`06`/`07` 因只读 `docs/api/README.md` 引用而在 `docs/baseline/` 原位标注 `历史快照 / 长期候选未签收`） |
| `review/` | 2 | 2026-11-18 PRD/四色模型评审闭环与首轮实现后回归复审记录 |
| `arch-governance/` | 6 | `refactor/arch-governance-v2`（基线 `9707e11`/`3d659e6`）阶段的架构现状盘点、问题台账与整改日志 |
| `engineering/adr/` | 6 | V1 快照/投影时代的 6 份历史架构决策记录（ADR） |
| `engineering/ddd-pr00/` | 6 | PR-00 DDD 架构整改基线文档集 |
| `engineering/ddd-r2-acceptance/` | 8 | DDD 第二/三轮重构验收记录（配套只读脚本/产物原位保留于 `docs/engineering/ddd-r2-acceptance/`） |
| `engineering/ddd-r2-naming/` | 1 | 第二轮源码命名与领域依赖审查说明（配套 `.tsv`/`.mmd` 原位保留于 `docs/engineering/ddd-r2-naming/`） |
| `engineering/phase2-business-audit/` | 5 | 早期 Phase 2 业务一致性审计（守恒矩阵、入口映射、状态机与反例记录） |
| `engineering/phase3-database-audit/` | 6 | 早期 Phase 3 V1 数据库存储、SQL 台账、分页与排序审计文档（配套探针脚本与样本数据原位保留于 `docs/engineering/phase3-database-audit/`，供 `verification/probes/pickup-count/run.py` 复用） |
| `engineering/phase4-acceptance/` | 8 | 早期 Phase 4.0/4.1 全站业务验收盘点与能力/生命周期/权限/覆盖矩阵 |
| `engineering/`（其他） | 3 | `jdbc-transaction-diagnostics.md`、`readability-campaign-tracker.md`、`retrospectives/2026-11-30-rework-retrospective.md` |

> 共归档 **64** 份历史 Markdown 文档至 `docs/archive/`（另 2 份 `docs/baseline/06～07` 因只读 `docs/api/README.md` 引用原位标注为 `历史快照 / 长期候选未签收`），**0 份审计历史被删除**，全部通过 `git mv` 完整保留 Git 重命名轨迹。
