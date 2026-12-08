# 阶段 0 可执行规格、质量门禁体系与 W6 10k/100k 性能基线

> 权威文档索引：[docs/README.md](../README.md) · 代码基准：`main@ee9ffd85` · 原始对比报告：[verification/volume/BASELINE_V2_COMPARISON.md](../../verification/volume/BASELINE_V2_COMPARISON.md)

本文档汇总“算力优先投入反证与规格裁判”原则下已落地 `main` 的阶段 0 可执行规格资产、自动化门禁体系，以及 W6 真实 MySQL 8.0 10k / 100k 压测基线与下一阶段性能优化路线。

---

## 1. 阶段 0 可执行规格体系（`spec/`）

所有规格坚持“**不依赖实现的裁判**”原则，以机器可读格式入库并直接驱动自动化校验：

| 规格目录 | 覆盖范围 | 机械校验入口 | 说明 |
|---|---|---|---|
| [spec/invariants/README.md](../../spec/invariants/README.md) | 全部 **38 个领域聚合**状态机（`aggregates/*.yaml`）、**20 条跨聚合守恒公式**（`conservation.yaml`）与已知缺失出口台账（`known-gaps.yaml`） | `python -m unittest discover -s verification/python -p "test_invariant_catalog.py" -v` | 强校验聚合集合、Java 状态枚举、83 个 `CommandId`、源码方法行闭包、超时/退避出口及 `MISSING_EXIT` 双向一致 |
| [spec/access/README.md](../../spec/access/README.md) | **83 个写命令 + 8 个专用写 + 29 个读视图 + 19 个专用读** × 全角色矩阵（[spec/access/matrix.yaml](../../spec/access/matrix.yaml)），绑定 `PermissionCatalog` 26 项权限码与 8 项角色常量 | `python verification/access/validate_matrix.py`<br/>`python verification/access/run_access_tests.py --spawn` | 纯 HTTP 黑盒裁判，覆盖 IDOR、跨商家/跨供应商隔离、26 项单权防删减/防互换、双人复核（Maker-Checker）、角色吊销后幂等回执二次复核及读侧脱敏 |
| [spec/tla/README.md](../../spec/tla/README.md) | 3 个高风险并发与“外部结果未知”协议的 TLA+ 形式化模型：`CheckoutReservation`、`WechatPaymentUnknown`、`RefundBudget`（含 `NonDivisible`） | `powershell -ExecutionPolicy Bypass -File spec\tla\run.ps1` | 穷举交错状态空间，验证不超卖、不重复确认/释放、未知态不放货不退库、单一 `out_refund_no`、退款总额不超过实付及活性收敛 |

---

## 2. 仓库自动化质量门禁矩阵

| 门禁层 | 核心命令 | 守护的不变量 |
|---|---|---|
| 本地推前总入口 | `python tools/pre_pr_check.py` | 按变更路径自动编排 worktree 重叠检测、基线计数、交付门禁、Python 单测、Spotless、契约同步、前端测试与可读性棘轮 |
| 静态与契约门禁 | `python tools/check_delivery.py` | JSON/XML/JS/Python/WXML 语法、零生产 Java 通配符导入、小程序零原始 UTC 切片、测试 ID 唯一性、`AGENTS.md` 体积棘轮与导航断链、OpenAPI/SDD/基线计数零漂移、已应用迁移不可变锁、`Dockerfile`/`compose.prod.yaml`/`.env.*` 安全基线 |
| OpenAPI 与客户端契约 | `python tools/verify.py` + `python tools/check_api_docs.py` | 从真实 Java 路由与 DTO 导出并核对 **80 个写命令 / 117 条路径 / 170 个 Schema**、100% 中文接口文档与防注水门禁、生成物零漂移 |
| 架构与代码卫生 | `mvn -B -ntp test -Dtest=ArchitectureTest,CodeHygieneArchitectureTest`<br/>`python tools/naming/audit.py --java-only --check` | 七模块单向依赖、领域层零基础设施污染、命名审计零违规 |
| 真实 MySQL 8.0 集成与 EXPLAIN 门禁 | `mvn -B -ntp -Pmysql-it verify`（单切片可用 `-Dit.test=RelationalEngineCutoverMySqlIT`） | 真实 InnoDB 事务并发、Flyway V1–V4 迁移幂等、PII 在线轮换与明文阻断、33 条关系引擎 SQL 全量 `EXPLAIN` 索引校验 |
| 前端与跨端视觉门禁 | `npm --prefix clients/admin-web run test:fe-all` + `fe-design-tokens-gate` + `visual-baseline.cjs compare` | 653 项前端单测、346 模块架构边界、0 硬编码色值、112 张跨端像素零漂移 |

> **门禁保留与瘦身边界**：遵循阶段 6 原则，**迁移不可变锁、错误码对齐、ArchUnit 依赖方向、PII 明文/密钥隔离、EXPLAIN 与 SQL 预算、设计变量 0 硬编码与视觉回归**属于核心不变量守卫，长期保留；历史围绕旧自研序列化/快照引擎的临时补丁将在旧引擎正式退役后同步收口。

---

## 3. W6 真实 MySQL 8.0 10k / 100k 压测基线（V1 vs V2）

在同一本机 MySQL 8.0.31 实例、同一随机种子（`seed = 20261205`）、同一 29 条读写路径与 `performance_schema` 探针框架下，对比旧 `STORE_BACKEND=mysql`（V1 `aggregate_snapshot`）与现行 `STORE_BACKEND=mysql-v2`（61 张关系表，`V1–V4` 切流基线）的真实测量数据如下（完整 29 路径数据见 [verification/volume/BASELINE_V2_COMPARISON.md](../../verification/volume/BASELINE_V2_COMPARISON.md)）：

| 维度 / 代表路径 | 10k · V1 | 10k · V2 | 100k · V1 | 100k · V2 | 实测结论 |
|---|---:|---:|---:|---:|---|
| MySQL 总磁盘占用 | 169.03 MiB | **89.86 MiB** (-46.8%) | 1,579.97 MiB | **770.59 MiB** (-51.2%) | 空间直接腰斩 |
| 灌数耗时（10.5万 / 101.3万聚合行） | 16.68 s | 18.63 s | 142.89 s | **126.55 s** (-11.4%) | 100k 写入吞吐反超 V1 |
| 物理业务表 / `aggregate_snapshot` | 10 / 存在 | 61 / **0** | 10 / 存在 | 61 / **0** | 100% 关系化 |
| `legacy_invoice_read`（P50） | 1,043.0 ms（1,166 SQL） | **26.6 ms**（6 SQL） | 8,033.9 ms（11,561 SQL） | **7.8 ms**（6 SQL） | **提速 1,034x** |
| `dashboard_platform_7d`（P50） | 112.7 ms（28 SQL） | **41.3 ms**（20 SQL） | 8,108.2 ms（58 SQL） | **2,175.6 ms**（20 SQL） | **提速 3.7x，扫描行 -64.7%** |
| `dashboard_merchant_7d`（P50） | 54.4 ms（45,705 行） | **45.2 ms**（5,377 行） | 6,430.3 ms（469,362 行） | **511.0 ms**（48,403 行） | **提速 12.6x，扫描行 -89.7%** |
| `write_checkout_preview`（P50） | 28.5 ms | 31.7 ms | 25.3 ms | 29.6 ms | 10k→100k 严格 O(1) |
| `write_order_place`（P50） | 31.8 ms | 32.0 ms | 30.5 ms | 33.5 ms | 10k→100k 严格 O(1) |

### 3.1 实测暴露的 4 类高优查询下推项（下一性能优化切片 `P2-9B` / V5 索引）

当前 `main` 上的 `mysql-v2` 首先保证了“38 聚合零语义回归切换”，W6 100k 压测同时诚实暴露了适配层尚未下推的 4 类热点，作为后续独立性能 PR 的明确验收目标：

1. **批量水合消除 N+1**：`MyBatisRelationalRepository.hydrateOrderedList()` 逐条 `findById` 改为批量 `IN` 查询；
2. **下推 `order_id` / `supplier_id` / `updated_at` 复合索引（V5 迁移）**：收口 `supplier_shipments_p1`、`filter_payments_by_order`、`filter_shipments_by_order`、`filter_refunds_by_order` 与 `supplier_reconciliation_json` 的内存过滤放大；
3. **`/api/me` 索引直查**：`AccessPolicy.accessContext` 直查 `role_binding`、`merchant(owner_id)` 与 `supplier_member(user_id)`，使 SQL 条数恒定 ≤ 5 且与全平台商家数无关；
4. **超大规模自提点分页**：`catalog_detail_mega_pickup` 将 90,000 自提点从商品详情内联拆出为独立分页接口（需前后端契约协同）。

复跑压测命令详见 [verification/volume/README.md](../../verification/volume/README.md) 与 [BASELINE.md](../../verification/volume/BASELINE.md)。
