> **⚠️ 历史快照 / 已被新版文档取代**：本文档记录早期阶段 0 规格与旧压测基线的历史快照，部分脚本与计数已退役。最新三层测试金字塔（Layer 1–3 与 5 条 Playwright 黄金主链路）、ArchUnit 守卫与工程门禁请阅读权威新版：**[本地开发与三层测试金字塔](../development/01-local-dev-and-testing.md)** 与 **[七模块 DDD 全景架构](01-ddd-7module-architecture.md)**。

# 阶段 0 可执行规格、Core 4 质量门禁体系与 W6 10k/100k 性能基线

> 权威文档索引：[docs/README.md](../README.md) · 代码基准：`main@287b8528` · CI 工作流：[.github/workflows/quality-gate.yml](../../.github/workflows/quality-gate.yml)

本文档汇总“算力优先投入反证与规格裁判”原则下已落地 `main@287b8528` 的阶段 0 可执行规格资产、收敛后的 **CI Core 4 Gates** 自动化门禁体系，以及 W6 真实 MySQL 8.0 10k / 100k 历史压测对比与 `V5` 索引收口情况。

---

## 1. 阶段 0 可执行规格体系（`spec/`）

所有规格坚持“**不依赖实现的裁判**”原则，以机器可读格式入库并直接驱动自动化校验：

| 规格目录 | 覆盖范围 | 机械校验入口 | 说明 |
|---|---|---|---|
| [spec/invariants/README.md](../../spec/invariants/README.md) | 全部 **38 个领域聚合**状态机（`aggregates/*.yaml`）、**20 条跨聚合守恒公式**（`conservation.yaml`）与已知缺失出口台账（`known-gaps.yaml`） | `python -m unittest verification/python/test_invariant_catalog.py -v` | 兼容无行号 `path/File.java` 与历史行号引用，采用**全文件与方法调用闭包的语义符号锚定**（消除常规代码编辑行号偏移导致的脆弱误报），强校验聚合顶层类型声明、Java 状态枚举 100% 一致、83 个 `CommandId`、触发器与领域变更方法调用链、守恒公式字段与防恒真退化、超时/退避出口及 `MISSING_EXIT` 双向一致 |
| [spec/access/README.md](../../spec/access/README.md) | **83 个写命令 + 8 个专用写 + 29 个读视图 + 19 个专用读** × 全角色矩阵（[spec/access/matrix.yaml](../../spec/access/matrix.yaml)），绑定 `PermissionCatalog` 26 项权限码与 8 项角色常量 | `python verification/access/validate_matrix.py`<br/>`python verification/access/run_access_tests.py --spawn` | 纯 HTTP 黑盒裁判，覆盖 IDOR、跨商家/跨供应商隔离、26 项单权防删减/防互换、双人复核（Maker-Checker）、角色吊销后幂等回执二次复核及读侧脱敏 |
| [spec/tla/README.md](../../spec/tla/README.md) | 3 个高风险并发与“外部结果未知”协议的 TLA+ 形式化模型：`CheckoutReservation`、`WechatPaymentUnknown`、`RefundBudget`（含 `NonDivisible`） | `powershell -ExecutionPolicy Bypass -File spec\tla\run.ps1` | 穷举交错状态空间，验证不超卖、不重复确认/释放、未知态不放货不退库、单一 `out_refund_no`、退款总额不超过实付及活性收敛 |

---

## 2. 仓库自动化质量门禁矩阵（CI Core 4 Gates）

GitHub Actions 主流水线（[.github/workflows/quality-gate.yml](../../.github/workflows/quality-gate.yml)）已精简收敛为 **`detect-scope` 智能分片 + Core 4 Gates + `quality-gate` fail-closed 聚合**：

| 门禁层 / CI Job | 核心命令 | 守护的不变量 |
|---|---|---|
| **`gate-backend-unit`**（后端编译与全量单测） | `mvn -B -ntp -T 1C test` | 七模块 Maven 编译、全量 Surefire 单测、ArchUnit 单向依赖与代码卫生（`ArchitectureTest`、`CodeHygieneArchitectureTest`）、以及通过 Maven 执行的 OpenAPI 契约导出零漂移门禁（`OpenApiExportRunnerTest`、`ApiDocumentationGateTest`：80 个写命令 / 117 条路径 / 170 个 Schema） |
| **`gate-frontend`**（前端构建与契约单测） | `npm --prefix clients/admin-web ci` → `run lint` → `run build` → `run test:fe-all` → `node verification/js/client-verification.cjs` | `oxlint` 零告警、TypeScript 严格构建（`react-router-dom@7.18.7` + `@tanstack/react-query@5.108.7`，零离线 Mock）、模块化架构边界、`00-design-tokens.css` 0 硬编码色值及跨端客户端契约覆盖 |
| **`gate-mysql-it`**（真实 MySQL 8.4 集成门禁） | `mvn -B -ntp -T 1C -Pmysql-it-core clean verify`（本地全量可用 `-Pmysql-it verify`） | 真实 MySQL 8.4 InnoDB 事务并发、Flyway `db/migration-v2/V1..V5` 61 表关系引擎迁移幂等、PII 在线轮换与明文阻断、核心关系引擎 SQL 全量 `EXPLAIN` 索引校验 |
| **`gate-docker-smoke`**（生产镜像与容器冒烟） | `docker/build-push-action@v6` + `python tools/docker_smoke.py --image yifulu-clearance-wholesale:ci-smoke` | 生产多阶段 Docker 镜像构建（GHA 层缓存）与非特权加固（UID `10001`、只读根文件系统）Spring Boot 容器连接真实 MySQL 8.4 启动与健康就绪探针核验 |
| **`quality-gate`**（聚合与离线交付安全校验） | 多进程并行运行 `verification/python/test_*.py` + `python tools/check_delivery.py` | 严格 fail-closed 核验 Core 4 Gates 结果、输出中文质量战报，校验 JSON/XML/JS/Python/WXML 语法、零通配符导入、导航断链、OpenAPI/客户端契约同步、`Dockerfile`/`compose.prod.yaml`/`.env.*` 密钥隔离 |
| 本地推前总入口 | `python tools/pre_pr_check.py` | 按变更路径自动编排 worktree 重叠检测、基线计数、交付门禁、Python 单测、Spotless、契约同步、前端测试与可读性棘轮 |

> **验证资产保留与退役边界**：仓库长期保留日常研发与 CI 必跑的 `verification/java`、`verification/js`、`verification/python`、`verification/access` 与 `verification/visual`（112 张跨端视觉基线）五类核心验证目录；早期非 CI 的重型探索压测/差分/模糊/探针脚手架随架构减法统一退役清理，其历史实测基线数据完整固化于下文供后续容量规划对照。

---

## 3. W6 真实 MySQL 8.0 10k / 100k 压测基线（V1 vs V2）

在同一本机 MySQL 8.0.31 实例、同一随机种子（`seed = 20261205`）、同一 29 条读写路径与 `performance_schema` 计量口径下，旧整包快照存储（V1）与现行 `STORE_BACKEND=mysql-v2`（61 张关系表）的历史实测对比数据如下：

| 维度 / 代表路径 | 10k · V1 | 10k · V2 | 100k · V1 | 100k · V2 | 实测结论 |
|---|---:|---:|---:|---:|---|
| MySQL 总磁盘占用 | 169.03 MiB | **89.86 MiB** (-46.8%) | 1,579.97 MiB | **770.59 MiB** (-51.2%) | 空间直接腰斩 |
| 灌数耗时（10.5万 / 101.3万聚合行） | 16.68 s | 18.63 s | 142.89 s | **126.55 s** (-11.4%) | 100k 写入吞吐反超 V1 |
| 物理业务表 / 整包快照表 | 10 / 存在 | 61 / **0** | 10 / 存在 | 61 / **0** | 100% 规范化关系表 |
| `legacy_invoice_read`（P50） | 1,043.0 ms（1,166 SQL） | **26.6 ms**（6 SQL） | 8,033.9 ms（11,561 SQL） | **7.8 ms**（6 SQL） | **提速 1,034x** |
| `dashboard_platform_7d`（P50） | 112.7 ms（28 SQL） | **41.3 ms**（20 SQL） | 8,108.2 ms（58 SQL） | **2,175.6 ms**（20 SQL） | **提速 3.7x，扫描行 -64.7%** |
| `dashboard_merchant_7d`（P50） | 54.4 ms（45,705 行） | **45.2 ms**（5,377 行） | 6,430.3 ms（469,362 行） | **511.0 ms**（48,403 行） | **提速 12.6x，扫描行 -89.7%** |
| `write_checkout_preview`（P50） | 28.5 ms | 31.7 ms | 25.3 ms | 29.6 ms | 10k→100k 严格 O(1) |
| `write_order_place`（P50） | 31.8 ms | 32.0 ms | 30.5 ms | 33.5 ms | 10k→100k 严格 O(1) |

### 3.1 W6 暴露查询热点的后续收口进展（`V5` 索引与批量水合）

针对 W6 100k 初版切流压测暴露的适配层查询放大点，现行主干已落地如下结构化优化：

1. **批量水合消除 N+1**：通过 `mybatis/engine/RelationalBatchHydrator` 与各子域适配器的 `findAllByIds` 批量 `IN` 水合替代逐条点查；
2. **`V5` 游标无 `filesort` 倒序分页与看板覆盖索引**：[db/migration-v2/V5__query_pushdown_indexes.sql](../../db/migration-v2/V5__query_pushdown_indexes.sql) 已为订单、订单行、支付单、退款单、售后工单、代发派单、包裹、水单、开票申请、清仓批次与议价单补齐 `ORDER BY updated_at DESC, id ASC` 复合索引与经营看板轻量覆盖索引；
3. **只读查询委派隔离**：公开目录、经营看板与财务/代发对账分别由 `RelationalCatalogQueryAdapter`、`RelationalDashboardQueryAdapter` 与 `RelationalReconciliationQueryAdapter` 直接通过覆盖/二级索引下推执行；
4. **超大规模自提点独立分页契约**：若未来单一自营主体自提点扩展至万级规模，仍需前后端契约协同将自提点列表从商品详情内联拆分为独立分页接口。
