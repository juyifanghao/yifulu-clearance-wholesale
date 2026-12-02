# 文档总索引与权威层级（`docs/`）

> 更新：2026-11-30｜代码基准：`main@3d659e6`（PR #111）
>
> **阅读原则**：所有文档按以下 4 个权威层级划分；当历史快照或候选设计与当前活文档或实际代码冲突时，以**第 1 层活文档 + 实际源码/OpenAPI 导出**为准。遵循仓库规则，历史审计、评审闭环与决策留档**仅标注状态或归档，不直接销毁**。

---

## 一、快速导航：按角色从这里开始

| 我想做什么 | 先看这 1～2 份文档 |
|---|---|
| **看当前项目真实阶段、边界与下一步计划** | [产品现状与规划](product/00-产品现状与规划.md) → [第一阶段试点方案草案](product/02-第一阶段试点方案草案.md) |
| **给老板演示并推进拍板会** | [混合 B2B 双板块演示手册](演示手册-混合B2B双板块.md) + [老板需求确认清单](product/01-老板需求确认清单.md) |
| **新工程师上手、跑通本地构建与验证** | [工程接手手册](HANDOFF.md) → [Git 工作流](engineering/git-workflow.md) |
| **查真实已上线的 HTTP 接口与写命令** | [API 契约说明](api/README.md) + [openapi.json](api/openapi.json) + [command-registry.json](api/command-registry.json) |
| **准备真实微信登录、支付与资金上线门禁** | [微信接入与资金边界](微信接入与资金边界.md) + [SDD-013 部署验证回滚及上线门槛](sdd/SDD-013-部署验证回滚及上线门槛.md) |

---

## 二、文档权威层级全景

### 第 1 层：当前生效活文档（Single Source of Truth）

| 文档 | 定位与职责 | 当前说明 |
|---|---|---|
| [product/00-产品现状与规划.md](product/00-产品现状与规划.md) | 产品方向、真实能力盘点、验证边界与四阶段推进路线 | **当前产品方向唯一总入口**（尚未由老板书面签收） |
| [product/01-老板需求确认清单.md](product/01-老板需求确认清单.md) | 老板拍板会待确认问题（Q1–Q5、P1–P9） | 所有结论必须记录确认人与日期 |
| [product/02-第一阶段试点方案草案.md](product/02-第一阶段试点方案草案.md) | 公司自营试点（A 模式）拆解与决策台账（D1–D9） | 待老板书面签收后进入生产接入 |
| [product/03-落地执行计划与情景预案.md](product/03-落地执行计划与情景预案.md) | 2026-11-26 → 2027-04-30 执行时间表、强制决策节点、S1–S5 主线与 O1–O11 叠加情景 | **唯一执行时间表**（取代 00 第 4 节路线图；未签收） |
| [HANDOFF.md](HANDOFF.md) | 工程师最短接手路径、五条主链路、ID 语义、权限与验证命令 | 权威工程操作入口 |
| [演示手册-混合B2B双板块.md](演示手册-混合B2B双板块.md) | `python tools/run_demo.py` 一键演示与四端分幕脚本 | `tools/run_demo.py` 直接引用该路径 |
| [微信接入与资金边界.md](微信接入与资金边界.md) | 微信登录、APIv3 直连/服务商配置、密钥边界与禁用红线 | 真实资金接入前必读 |
| [engineering/git-workflow.md](engineering/git-workflow.md) | 分支、提交规范、生成物规则、PR 门禁与 Squash 合并 | 工程交付硬约束 |
| [engineering/coding-and-api-conventions.md](engineering/coding-and-api-conventions.md) | 分层对象边界（DTO/VO/PO）、接口命令命名、金额/时间/错误码规范与本地推前门禁 | 人类与 AI 编码速查卡，配合 `python tools/pre_pr_check.py` |
| [engineering/agent-workflow.md](engineering/agent-workflow.md) | AI 协作规则与 `$evidence-driven-change` 技能用法 | 配合根目录 [AGENTS.md](../AGENTS.md) 使用 |
| [engineering/parallel-work.md](engineering/parallel-work.md) | 多 Agent/多分支基线、单写者文件、测试 ID、测试库隔离与合并清单 | 配合 `.github/CODEOWNERS` 使用 |
| [engineering/retrospectives/2026-11-30-rework-retrospective.md](engineering/retrospectives/2026-11-30-rework-retrospective.md) | 本轮 Bug、返工与重复修改的根因复盘及预防机制 | 高风险变更前先读；反证透镜见 `.agents/skills/evidence-driven-change/references/recurring-defect-lenses.md` |

### 第 2 层：契约导出、领域设计（v2.1 基线）与图示

| 路径 | 定位与现状 |
|---|---|
| [api/README.md](api/README.md)、[api/openapi.json](api/openapi.json)、[api/command-registry.json](api/command-registry.json) | 由 `python tools/verify.py` 从实时 Java 路由与 record 自动导出（当前 **80 个写命令 / 115 条路径 / 167 个 Schema**）；CI 强制零漂移与基线计数校验 |
| [engineering/ddd-pr00/](engineering/ddd-pr00/README.md)、[ddd-r2-acceptance/](engineering/ddd-r2-acceptance/acceptance.md)、[ddd-r2-naming/](engineering/ddd-r2-naming/README.md)、[phase2-business-audit/](engineering/phase2-business-audit/README.md)、[adr/](engineering/adr/catalog-read-snapshot.md) | DDD 重构与 Phase-2 业务一致性审计档案；每份含自身基线 SHA、发现项与验收记录。按其中登记的状态读取，不代表全部问题仍开放 |
| [sdd/README.md](sdd/README.md) 与 `docs/sdd/SDD-000`～`014` | 当前 v2.1 核心工程契约与安全不变量（`tools/check_delivery.py` 校验从 `SDD-000` 起连续编号 ≥15 份）。注：PR #14–#41 新增的代发供应商、自营开票、微信发货同步、物流/面单适配器已落地代码与 OpenAPI，待第一阶段拍板后按需补写 SDD |
| [01-产品PRD-v1.1-工程评审修订版.md](01-产品PRD-v1.1-工程评审修订版.md)、[02-四色建模与DDD确认-v1.1.md](02-四色建模与DDD确认-v1.1.md)、[diagrams/](diagrams/) | 当前 v2.1 内核实现所对应的工程评审版 PRD、四色事件风暴模型与 4 张 Mermaid 源图 |
| [04-需求实现验收追踪矩阵.md](04-需求实现验收追踪矩阵.md) | FR/AC → SDD → 代码 → 验证状态追踪表（保留显式待验缺口） |

### 第 3 层：综合 B2B 长期候选设计（vNext，未签收、禁止擅自实现）

> 依据 `AGENTS.md` 与 2026-11-22 状态更正：以下文档为**综合 B2B 长期候选设计库**，**不是当前试点承诺或实时接口**，仅在试运营验证需求并获业务/合规书面批准后分步启用。

- [baseline/04-v2.1-to-b2b-p0-delta-migration.md](baseline/04-v2.1-to-b2b-p0-delta-migration.md)（v2.1 到 vNext 差异分析）
- [baseline/05-b2b-p0-implementation-migration-plan.md](baseline/05-b2b-p0-implementation-migration-plan.md)（候选 PR-01～08 拆分计划；企业采购组织早期原型已归档至 Git Tag `archive/buyer-org-rbac-v2`）
- [baseline/06-b2b-p0-prd-vnext-dev-baseline.md](baseline/06-b2b-p0-prd-vnext-dev-baseline.md)（候选综合 B2B PRD）
- [baseline/07-pr00-requirements-interfaces-domain-acceptance-matrix.md](baseline/07-pr00-requirements-interfaces-domain-acceptance-matrix.md)（候选追踪矩阵）
- [sdd/SDD-015-综合B2B领域边界与数据迁移-vNext.md](sdd/SDD-015-综合B2B领域边界与数据迁移-vNext.md)、[sdd/SDD-016-P0付款验收结算与费用契约-vNext.md](sdd/SDD-016-P0付款验收结算与费用契约-vNext.md)
- [api/openapi-p0-vnext-proposal.json](api/openapi-p0-vnext-proposal.json)（提案 OpenAPI，非运行路由）

### 第 4 层：里程碑快照与历史只读留档（不可当当前状态读取）

| 文档 / 目录 | 历史时期与用途 | 查阅注意事项 |
|---|---|---|
| [00-交付与验证报告.md](00-交付与验证报告.md)、[实施验收报告-v2.1.md](实施验收报告-v2.1.md) | 由 `python tools/sync_reports.py --write-docs` 生成的周期性里程碑快照 | 两份内容高度重叠；实时测试结果以本地运行生成的 `verification/results/*summary.json` 和 CI `Quality Gate` 为准 |
| [验收手册.md](验收手册.md) | 原 v2.0 验收手册框架 | 现行完整命令见 [HANDOFF.md](HANDOFF.md) §7；其 G 节人工签收仍为上线前待填门禁 |
| [基线审计报告-当前版.md](基线审计报告-当前版.md) | 2026-11-18（`6f36995`）冻结基线审计快照 | 文件名含“当前版”系历史命名，所列旧缺陷已在后续 PR 中修复，切勿当现状 |
| [供应商工作台-S01-S05交付与验收报告.md](供应商工作台-S01-S05交付与验收报告.md) 与 [evidence/supplier-console/](evidence/supplier-console/) | 2026-11-21 PR #4 商家工作台改造交付与 Mock 截图 | **术语注意**：此处“供应商工作台”指**商家工作台（`#merchant`）**，不是 PR #15 新增的**合作代发供应商门户（`#supplier`）** |
| [实施变更记录-v2.1.md](实施变更记录-v2.1.md)、[旧版资产处置与技术取舍.md](旧版资产处置与技术取舍.md)、[traceability.json](traceability.json) | 早期 v2.0/v2.1 演进与取舍留档 | 保留架构取舍依据，细节已被后续 PR 演进覆盖 |
| [review/01-PRD与四色模型评审闭环.md](review/01-PRD与四色模型评审闭环.md)、[review/02-实现后回归复审.md](review/02-实现后回归复审.md) | 2026-11-18 早期工程自审与回归留档 | 历史评审审计轨迹 |
| [baseline/01-易富路双板块产品PRD-v1.0.md](baseline/01-易富路双板块产品PRD-v1.0.md)、[baseline/02-易富路双板块四色建模与DDD领域模型-v1.0.md](baseline/02-易富路双板块四色建模与DDD领域模型-v1.0.md)、[baseline/03-业务决策台账与评审签收清单.md](baseline/03-业务决策台账与评审签收清单.md) | 2026-11-15 v1.0 早期草案与首轮评审台账 | 已被 v1.1 与 `docs/product/` 取代，仅作历史决策追溯 |

---

## 三、常用术语防混淆对照

| 易混称呼 | 权威对应 |
|---|---|
| 商家工作台（早期 PR #4 曾叫“供应商工作台 S01–S05”） | `/console/#merchant`，面向销售主体（`SELF_OPERATED` / `FACTORY` / `MERCHANT`） |
| 合作代发供应商门户（PR #15+） | `/console/#supplier`，面向自营一件代发合作厂（`Supplier`），脱敏隔离订单售价与成本 |
| 阶段 1～4 / 切片 P1～P5 / 模式 A·B·C | 见 [product/00-产品现状与规划.md](product/00-产品现状与规划.md)（当前唯一产品推进口径） |
| `PR-00`～`PR-08` / vNext | 见 `docs/baseline/04～07`（长期候选综合 B2B 规划，需试点后按信号解锁） |
