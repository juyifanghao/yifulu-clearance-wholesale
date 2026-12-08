> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# Phase 4.0 基线验证执行结果与环境阻塞报告

> **固定基线提交（`PINNED_SHA`）**：`1c885b4128f9344e8e65358d52f170b0e5be21e3`（PR `#214`，合入时间 `2026-12-04T02:29:46Z`）  
> **严格基线隔离声明**：第一至第五节所有测试执行记录均严格锚定 **`1c885b4128f9344e8e65358d52f170b0e5be21e3`**；第六节单独记录 `1c885b41` 之后合入 `origin/main` 的提交（含 `acc-mysql` 在 `333f0846` 上的增量复验及 `FIND-SEED-01` 实证），**绝不混入 `1c885b41` 基线结论**。  
> **安全与脱敏说明**：全程未连接任何生产数据库或本机 3306 宿主机服务，未发起任何真实资金交易；所有命令中的数据库密码、加密主密钥与测试口令均已脱敏为 `***`。

---

## 一、验收环境与隔离证明

| 维度 | `acc-lead` 本地隔离环境（Windows） | `acc-mysql` 本地隔离环境（Windows） | 远端 CI 环境（GitHub Actions） |
|---|---|---|---|
| **固定代码 SHA** | `1c885b4128f9344e8e65358d52f170b0e5be21e3` | `1c885b4128f9344e8e65358d52f170b0e5be21e3`（增量复验另见第六节 `333f0846`） | `1c885b4128f9344e8e65358d52f170b0e5be21e3`（`Quality Gate` Run `47252009263`, Job `144769876218`） |
| **JDK / Maven** | Oracle Java HotSpot(TM) `17.0.12` / Maven `3.8.8` | Oracle Java HotSpot(TM) `17.0.12` / Maven `3.8.8` | Java 17 / Maven |
| **Node / Python** | `Node v22.16.0` / `npm 10.9.2` / `Python 3.11.9` | `Python 3.11.9` | Node 22 / Python 3.11 / Docker |
| **真实 MySQL 形态与版本** | **本地 MySQL `8.0.31` 一次性实例**（`mysqld.exe --no-defaults --initialize-insecure`，独立临时 datadir，仅绑定 `127.0.0.1:13306`） | **本地 MySQL `8.0.31` 一次性实例**（独立临时 datadir，仅绑定 `127.0.0.1:13313`；另 `acc-lifecycle-1` 反例复现用 `127.0.0.1:13314`） | 官方 **`mysql:8.4`** 服务容器（`ubuntu-latest`） |
| **隔离库与账号** | `p4acc_market_test`、`p4acc_smoke_test`、`p4acc_seed_bank_test`、`p4acc_seed_idemp_test`（`ALLOW_TEST_DATABASE=true`） | `p4acc_mysql_src_test`、`p4acc_mysql_dst_test`、`p4acc_mysql_pr215_test`；专用应用账号 `p4acc_app@127.0.0.1` + 最小权限恢复账号 `yifulu_restore_drill@127.0.0.1`（仅 `yifulu\_rv\_%`） | `yifulu_market_test` |
| **正式应用宿主与端口** | Spring Boot `3.5.16` fat-jar（`market-app-2.1.0-candidate.jar`），端口 `18080`（IT/Smoke 动态端口） | Spring Boot `3.5.16` fat-jar，端口 `18081` | Spring Boot `3.5.16` fat-jar + Docker 硬化镜像（`LIVE_MODE=true`） |
| **零冒充与零触碰声明** | **0 H2 / 0 内存 / 0 文件冒充 MySQL**；**零触碰本机 3306 与生产库**；执行完毕均已 `mysqladmin shutdown` 停库并删除临时 datadir | 同左（全部临时 worktree、实例与 datadir 已彻底清理） | 官方 MySQL 8.4 隔离容器 |

---

## 二、Stage 1：非 MySQL 基线验证套件实测（`PINNED_SHA = 1c885b41`，12/12 PASS）

> 日志汇总 JSON：`C:\Users\Profe\.gemini\antigravity-cli\brain\f9a99127-8f1d-45f9-9a1f-2a22cdf8105a\scratch\baseline-logs\stage1-summary.json`

| # | 验证项与执行命令 | SHA | 证据等级 | 执行时间（UTC） | 耗时 | Exit | 关键实测结果 |
|---|---|---|---|---|---:|---:|---|
| 01 | **控制台构建与前端基础门禁**<br>`python tools/build_console.py` | `1c885b41` | `build` + `unit` | `02:39:06Z`–`02:39:26Z` | 20.39s | `0` | `npm ci` + `oxlint` 0 错 + `test:finance`（4 文件 13/13）+ `tsc -b && vite build`（407ms）同步输出至 `market-app/.../static/console` |
| 02 | **全量前端行为、架构与小程序类型门禁**<br>`npm --prefix clients/admin-web run test:fe-all` | `1c885b41` | `unit`（L2） | `02:39:26Z`–`02:39:49Z` | 22.44s | `0` | `verify-fe-architecture` 125 模块 0 违规、`mp-checkjs` 0 错、24 个 JS 行为单测 `276/276` + `test:finance` `13/13` = **`289/289 PASS`** |
| 03 | **契约生成、API 文档门禁与离线核心/微信/Round4 套件**<br>`python tools/verify.py` | `1c885b41` | `unit`（L2，离线内存/文件/合成微信） | `02:39:49Z`–`02:40:35Z` | 46.59s | `0` | 80 命令 / 116 路径 / 170 Schema，`API_DOCS_GATE_OK`；Core `173/0` + WeChat `42/0` + Round4 `10/0` = **`225/0 PASS`** |
| 04 | **生成物零漂移检查**<br>`git diff --exit-code -- docs/api/openapi.json docs/api/command-registry.json clients/admin-web/src/generated/contracts.ts clients/mini-program/generated/commands.js tools/legacy-operator/contracts.js` | `1c885b41` | `build`（契约） | `02:40:35Z`–`02:40:35Z` | 0.05s | `0` | 5 份生成契约与仓库提交字节级一致（零漂移） |
| 05 | **权威基线计数一致性**<br>`python tools/generate_baseline.py --check` | `1c885b41` | `build`（契约） | `02:40:35Z`–`02:40:36Z` | 0.09s | `0` | `{"baseline":"ok","commands":80,"commandPaths":80,"nonCommandPaths":36,"paths":116,"schemas":170,"migrations":["V1".."V8"],"miniProgramPages":15,"sdds":17}` |
| 06 | **可读性棘轮门禁（GUARD-21~26）**<br>`python tools/check_readability_ratchet.py` | `1c885b41` | `unit`（静态） | `02:40:36Z`–`02:40:40Z` | 4.19s | `0` | 全部 189 项基线零新增违规（`java_magic_string=0`, `mini_app_wxss_lines=0`, `failures=0`） |
| 07 | **Python 工具与治理门禁单测**<br>`python -m unittest discover -s verification/python -p "test_*.py" -v` | `1c885b41` | `unit`（L2） | `02:40:40Z`–`02:41:23Z` | 43.55s | `0` | 9 个测试文件 **`64/64 OK`** |
| 08 | **全端客户端契约校验（含 Mock `wx`）**<br>`node verification/js/client-verification.cjs` | `1c885b41` | `mock`（L2） | `02:41:23Z`–`02:41:25Z` | 1.46s | `0` | **`C001–C046` 46/0 PASS** |
| 09 | **HTTP 验收套件（含 2 次进程重启）**<br>`python tools/http_acceptance.py --spawn` | `1c885b41` | `HTTP`（L3，`LocalServer + File`） | `02:41:25Z`–`02:41:37Z` | 12.76s | `0` | **`H001–H074` 74/0 PASS**（覆盖 35/80 命令，含 2 次进程重启恢复） |
| 10 | **浏览器行为 E2E（LocalServer + Headless Chrome）**<br>`node verification/js/live-behavioral-e2e.cjs --spawn` | `1c885b41` | `browser`（L5 Web / File） | `02:41:37Z`–`02:42:44Z` | 66.98s | `0` | **`B001–B011` 11/0 PASS**（覆盖 30/80 命令，含 N+1、B009 沙箱闭环、B010/B011 TX-00） |
| 11 | **浏览器探测自检脚本**<br>`python verification/js/probe-browser-run.py` | `1c885b41` | `browser`（工具） | `02:42:44Z`–`02:44:00Z` | 75.57s | `0` | `early-exit PASS`, `case PASS`, `supervisor PASS`（3/3） |
| 11b | **孤儿小程序单测独立实测（未接入 CI）**<br>`node --test verification/js/fe-mp-ui-invoice-history-193-194.test.mjs` | `1c885b41` | `unit`（L2） | `02:58Z` 独立实测 | <1s | `0` | **`4/4 PASS`**（登记 `FIND-GATE-02`：用例有效但未接入 `package.json`/CI） |

---

## 三、Stage 2：真实本地 MySQL `8.0.31` 集成、正式宿主与门禁套件（`PINNED_SHA = 1c885b41`）

> 日志汇总 JSON：`C:\Users\Profe\.gemini\antigravity-cli\brain\f9a99127-8f1d-45f9-9a1f-2a22cdf8105a\scratch\baseline-logs\stage2-summary.json`

### 3.1 Stage 2 主流程汇总
| # | 验证项与执行命令 | SHA | 证据等级 | 执行时间（UTC） | 耗时 | Exit | 关键实测结果与诊断 |
|---|---|---|---|---|---:|---:|---|
| 12 | **全量构建、单测、架构与 28 个真实 MySQL IT**<br>`mvn -B -ntp -Pmysql-it clean verify`（`ALLOW_TEST_DATABASE=true`, `MYSQL_TEST_URL=jdbc:mysql://127.0.0.1:13306/p4acc_market_test`, `MYSQL_TEST_PASSWORD=***`） | `1c885b41` | `build` + `unit` + **`real MySQL`（L4-DB & L4）** + `browser` | `02:44:26Z`–`02:51:33Z` | 426.88s (7m04s) | **`0`** | 8 模块 Spotless & 构建全 `SUCCESS`；Surefire **89 个测试类文件 / 90 个执行套件 `488/0/0/0`**；Failsafe **28 `*IT.java` `74/0/0/0`**（含 5 个 `assumeTrue` IT 全部 0 skip、含 `SpringMySqlBrowserE2EIT` B001–B011） |
| 13 | **Spring Boot + MySQL 正式宿主运维冒烟**<br>`python tools/spring_mysql_smoke.py`（`DB=p4acc_smoke_test`） | `1c885b41` | **`real MySQL` + `HTTP`（L4）** | `02:51:33Z`–`02:51:45Z` | 12.21s | **`0`** | 9/9 `true`（`spring_boot_started`, `hikari_pool_started`, `flyway_migrated`, `structured_json_logs`, `health_up`, `actuator_probes_up`, `browser_security_filter_active`, `mysql_admin_session_verified`, `console_static_served`） |
| 14a | **端口 `18080` 正式宿主 + `seed_demo.py`（`BANK_TRANSFER_ENABLED=true`）**<br>`java -jar market-app.jar (PORT=18080, DB=p4acc_seed_bank_test, BANK=true)` + `python tools/seed_demo.py` | `1c885b41` | **`real MySQL` + `HTTP`（L4）** | `02:51:45Z`–`02:52:01Z` | 16.07s | **`1`（代码缺陷）** | Flyway `V1–V8` 8/8 `success=1`；复现 `1c885b41` 演示脚本缺陷 **`FIND-SEED-00`**（`tools/seed_demo.py:1695` 调 `payment.create(BANK)` 选了非自营商品被服务端正确拒绝 `422 BANK_SELF_OPERATED_ONLY`）；已由 PR `#215` 修复（但 `#215` 又引入 `FIND-SEED-01`，见第六节） |
| 14b | **端口 `18080` 正式宿主 + `seed_demo.py` 双跑幂等（`BANK_TRANSFER_ENABLED=false`）**<br>`java -jar market-app.jar (PORT=18080, DB=p4acc_seed_idemp_test, BANK=false)` + `seed_demo.py` × 2 | `1c885b41` | **`real MySQL` + `HTTP`（L4）** | `02:52:01Z`–`02:52:20Z` | 18.97s | Run1 `0` / Run2 `0` | Flyway `V1–V8` 8/8 `success=1`；Run 1 建 7 类目 / 3 商家 / 3 自提点 / 15 在售商品 / 4 已付订单（GMV 253,300 分）；Run 2 全部 **14 个样本 ID 100% 一致**、32 类业务聚合行数严格一致（仅预期增加 11 条登录 `Session` 与 1 条 `InboxEntry`） |
| 15 | **全栈交付总门禁**<br>`python tools/check_delivery.py --require-results --require-browser --require-spring-mysql-browser` | `1c885b41` | 聚合门禁 | `02:52:20Z`–`02:53:32Z` | 71.51s | **`0`** | **`passed=185, failed=0`**（784 观测点、98 场景、80 命令首调 80/80 200、撤权 80/80 拒绝、`API_DOCS_GATE_OK`） |
| 16a | **全量本地预检初次执行（高并发负载下）**<br>`python tools/pre_pr_check.py --all` | `1c885b41` | 综合门禁 | `02:53:32Z`–`02:57:14Z` | 222.3s | `1`（宿主机 OOM） | 前 8 步（`worktree-overlap`/`spotless`/`verify-contracts`/`zero-drift`/`baseline-counts`/`python-tests`/`readability-ratchet`/`fe-build`）全 PASS；第 9 步 `fe-gates-and-parity` 因当时多并行工作流并发压测导致 Windows 宿主机内存紧张，触发 Node V8 Zone OOM / `spawn UNKNOWN`（14/176 进程未起，凡启动用例全绿；此前步骤 02 单独执行为 289/289 PASS） |
| 16b | **全量本地预检首次复跑（未显式传 `--base`）**<br>`python tools/pre_pr_check.py --all` | `1c885b41` | 综合门禁 | `03:07Z`–`03:11Z` | ~220s | `1`（参数漂移） | 因默认 `--base origin/main`，而此时主线已合入收紧棘轮的 PR `#216`（`380f1c7e`），导致旧 SHA `1c885b41` 触发预期 `BASELINE_ADDED_KEY`（`BuyerCenterModals.tsx`、`storefrontApi.ts`） |
| 16c | **全量本地预检低负载同 SHA 复验**<br>`python tools/pre_pr_check.py --all --base 1c885b4128f9344e8e65358d52f170b0e5be21e3` | `1c885b41` | 综合门禁 | `03:18:48Z`–`03:28:24Z` | 575.5s | **`0`** | **全 12 步 PASS**（`worktree-overlap` 16.8s、`spotless` 6.0s、`verify-contracts` 105.1s、`zero-drift` 0.1s、`baseline-counts` 0.3s、`python-tests` 76.1s、`readability-ratchet` 7.9s、`fe-build` 10.7s、`fe-gates-and-parity` 79.8s、`client-contracts` 3.1s、`maven-test` 178.7s、`delivery-and-migration-lock` 88.8s，`passed=185, failed=0`），证实 `16a` 确系高并发宿主机内存压力而非代码缺陷 |

### 3.2 28 个真实 MySQL `*IT.java` 逐类核验清单（`12_mvn_mysql_it_clean_verify.log` 逐行复核）
> 汇总：Failsafe **28 个 `*IT.java` 共 `Tests run: 74, Failures: 0, Errors: 0, Skipped: 0`**；标 **[assumeTrue 核验]** 的 5 个 IT 均已在本地 MySQL 8.0.31 与远端 CI MySQL 8.4 上确认 **真实执行、0 跳过**。

| # | `*IT.java` 测试类 | Tests run | Failures | Errors | Skipped | 本地耗时 (s) | 覆盖性质与核验说明 |
|---:|---|---:|---:|---:|---:|---:|---|
| 1 | `AccountDeletionConcurrencyIT` | 1 | 0 | 0 | 0 | 11.96 | L4-DB PASS（MySQL 并发锁） |
| 2 | `DashboardProjectionMySqlIT` | 4 | 0 | 0 | 0 | 5.751 | L4-DB PASS **[assumeTrue 核验：0 skip]** |
| 3 | `DashboardQueryBenchmarkMySqlIT` | 1 | 0 | 0 | 0 | 6.396 | L4-DB PASS **[assumeTrue 核验：0 skip]**；`orders=1000 encrypted=true elapsedMs=45 paidOrders=136` |
| 4 | `EvidencePublicationIT` | 10 | 0 | 0 | 0 | 11.83 | L4-DB PASS |
| 5 | `FlywayMySqlIT` | 2 | 0 | 0 | 0 | 4.054 | L4-DB PASS（空库与历史库 V1–V8 迁移） |
| 6 | `JdbcContentionIT` | 5 | 0 | 0 | 0 | 6.486 | L4-DB PASS（行锁竞争与隔离） |
| 7 | `MerchantPayeeBackfillMySqlIT` | 3 | 0 | 0 | 0 | 3.079 | L4-DB PASS **[assumeTrue 核验：0 skip]** |
| 8 | `MultiInstanceJobCoordinationMySqlIT` | 1 | 0 | 0 | 0 | 2.090 | L4-DB PASS **[assumeTrue 核验：0 skip]** |
| 9 | `MySqlIT` | 1 | 0 | 0 | 0 | 16.13 | L4-DB PASS（`MySqlVerification` 核心 MySQL 套件） |
| 10 | `Phase2Pr01ConcurrencyIT` | 1 | 0 | 0 | 0 | 2.924 | L4-DB PASS（身份/RBAC/撤权并发） |
| 11 | `Phase2Pr02SnapshotIsolationIT` | 1 | 0 | 0 | 0 | 2.281 | L4-DB PASS（`REPEATABLE_READ` 快照隔离） |
| 12 | `Phase2Pr03PaymentFundsConcurrencyIT` | 1 | 0 | 0 | 0 | 5.240 | L4-DB PASS（支付资金并发） |
| 13 | `PiiEncryptionAndBackupIT` | 1 | 0 | 0 | 0 | 52.15 | L4-DB PASS（PII 信封加密轮换 + 备份恢复集成） |
| 14 | `RepositoryContractMySqlIT` | 2 | 0 | 0 | 0 | 0.615 | L4-DB PASS **[assumeTrue 核验：0 skip]** |
| 15 | `SpringMySqlBrowserE2EIT` | 1 | 0 | 0 | 0 | 72.54 | **L4 + L5 Web PASS**（Spring Boot fat-jar + MySQL 8.0.31 + Headless Chrome `B001–B011`） |
| 16 | `SpringMySqlSmokeIT` | 1 | 0 | 0 | 0 | 10.87 | **L4 PASS**（Spring Boot fat-jar + MySQL 8.0.31 运维冒烟） |
| 17 | `CatalogCutoverCounterexamplesIT` | 5 | 0 | 0 | 0 | 5.629 | L4-DB PASS |
| 18 | `CatalogProjectionRebuildIT` | 4 | 0 | 0 | 0 | 4.317 | L4-DB PASS |
| 19 | `HistoricalRefundSourceIT` | 1 | 0 | 0 | 0 | 1.181 | L4-DB PASS |
| 20 | `HistoricalShipmentRefundIT` | 1 | 0 | 0 | 0 | 0.971 | L4-DB PASS |
| 21 | `InvoiceClaimConcurrencyIT` | 1 | 0 | 0 | 0 | 1.879 | L4-DB PASS |
| 22 | `LegacyClearanceRestockIT` | 4 | 0 | 0 | 0 | 5.184 | L4-DB PASS |
| 23 | `LegacyStockIdentityIT` | 7 | 0 | 0 | 0 | 10.34 | L4-DB PASS |
| 24 | `LegacyWarehouseCountIT` | 6 | 0 | 0 | 0 | 8.430 | L4-DB PASS |
| 25 | `PickupCountIT` | 1 | 0 | 0 | 0 | 0.781 | L4-DB PASS |
| 26 | `ReturnShipmentDeadlineIT` | 1 | 0 | 0 | 0 | 1.029 | L4-DB PASS |
| 27 | `WaybillIdempotencyIT` | 1 | 0 | 0 | 0 | 1.327 | L4-DB PASS |
| 28 | `WechatSplitDeliveryIT` | 6 | 0 | 0 | 0 | 8.055 | L4-DB PASS |
| **合计** | **28 个 `*IT.java`** | **74** | **0** | **0** | **0** | — | **28/28 真实执行通过，0 失败，0 错误，0 跳过** |

---

## 四、`acc-mysql` 独立 CLI 空库迁移、加密备份与最小权限恢复演练（`PINNED_SHA = 1c885b41`）

> 执行环境：本地 MySQL `8.0.31` 一次性实例（`127.0.0.1:13313`）+ Spring Boot `3.5.16` 端口 `18081`；汇总 JSON：`C:\Users\Profe\.gemini\antigravity-cli\brain\b4a0aed1-b3b7-4a6b-8989-27b2b6d7878f\scratch\logs\acc-mysql-cli-summary.json`。所有临时 worktree、实例与 datadir 执行完毕后已彻底清理。

| # | 验证项与脱敏命令 | SHA | 证据等级 | 执行时间（UTC） | 耗时 | Exit | 关键统计与实证结论 |
|---|---|---|---|---|---:|---:|---|
| M1 | **Spring Boot fat-jar 构建与单测**<br>`mvn -B -ntp package`（零 `-DskipTests`） | `1c885b41` | `build` + `unit` | `03:03:07Z`–`03:06:44Z` | 216.9s | `0` | 8 模块全 `SUCCESS`；Surefire `488/0/0/0`；产出 `market-app-2.1.0-candidate.jar` |
| M2 | **空库 Flyway `V1–V8` 全量迁移与启动门禁**<br>`java -jar market-app.jar (PORT=18081, STORE_BACKEND=mysql, DB=p4acc_mysql_src_test, DB_PASSWORD=***, PII_KEYS=***, PICKUP_SECRET=***)` | `1c885b41` | `real MySQL` + `HTTP` | `03:08:44Z`–`03:08:56Z` | 12.4s | `0` | `flyway_schema_history` **8/8 `success=1`**（含 `V6` JDBC Java 迁移 `rebuild catalog history`）；`/api/health` 4 探针全 `UP`；空 `DB_PASSWORD` 在 `MarketConfiguration.java:64` 快速 fail-closed |
| M3 | **源库真实业务数据写入（含 PII 密文与证据文件）**<br>`python tools/seed_demo.py --base-url http://127.0.0.1:18081 --admin-login p4acc_mysql_admin --admin-password ***`（`BANK=false`） | `1c885b41` | `real MySQL` + `HTTP` | `03:08:56Z`–`03:09:03Z` | 6.83s | `0` | 写入 `aggregate_snapshot=571`（34 类聚合）、**`$._enc` PII 密文行=163**、`Evidence=20`（20 磁盘私有文件）、`catalog_projection=15`、`dashboard_order_fact=4`、`dashboard_payment_fact=4`、`unique_claim=58`、`dashboardDrift=0` |
| M4 | **加密备份 CLI（`tools/backup_market.py`）**<br>`python tools/backup_market.py --jdbc-url jdbc:mysql://127.0.0.1:13313/p4acc_mysql_src_test --user p4acc_app --password-env DB_PASSWORD(***) --data-dir <src_data> --out <backup.enc>` | `1c885b41` | `real MySQL` | `03:09:04Z`–`03:09:06Z` | 1.83s | `0` | 静默源后 `mysqldump --single-transaction` + `private-evidence.tar.gz` + SHA-256 `manifest.json` + AES-256-GCM 加密：`status=ENCRYPTED_BACKUP_READY`, `encryptedSizeBytes=688473`, `dbEvidenceCount=20`, `evidenceBlobCount=20` |
| M5a | **恢复校验 CLI 负向最小权限门禁（越权拒绝）**<br>`python tools/restore_verify.py --backup <backup.enc> --host 127.0.0.1 --port 13313 --restore-user p4acc_app --password-env RESTORE_VERIFY_PASSWORD(***)`（未传豁免参数） | `1c885b41` | `real MySQL` | `03:09:06Z`–`03:09:08Z` | 2.44s | **`1`（预期拦截）** | `SHOW GRANTS` 门禁检出 `p4acc_app` 持有 `p4acc\_mysql\_%` 超出 `yifulu_rv_*` 白名单，直接中止：`RuntimeError: Restore user holds grant outside yifulu_rv_* allowlist`（零建库零写入） |
| M5b | **恢复校验 CLI 正向最小权限演练（零豁免）**<br>`python tools/restore_verify.py --backup <backup.enc> --host 127.0.0.1 --port 13313 --restore-user yifulu_restore_drill --password-env RESTORE_VERIFY_PASSWORD(***) --temp-schema yifulu_rv_p4acc_mysql_restore_verify_test` | `1c885b41` | `real MySQL` | `03:09:08Z`–`03:09:14Z` | 6.17s | **`0`** | 零越权豁免通过：`status=RESTORE_VERIFIED`, `totalSnapshotRows=571`, `decodedAggregates=571`, `encryptedRows=163`, `verifiedEvidenceBlobs=20`, `unreferencedEvidenceFiles=[]`, `interruptedEvidenceFiles=[]`, `manifestChecksumsVerified=true`；`finally` 自动清理临时库后 `SHOW DATABASES LIKE 'yifulu_rv_%'` 为空 |
| M6a | **独立恢复库 `p4acc_mysql_dst_test` 全量导入与逐表核对**<br>`BackupArchiveCipher decrypt` + `mysql --binary-mode p4acc_mysql_dst_test < database.sql` + 还原 `private-evidence` | `1c885b41` | `real MySQL` | `03:09:15Z`–`03:09:16Z` | 1.31s | **`0`** | 源库 vs 恢复库 **100% 严格一致**：10 张表行数完全相等（`aggregate_snapshot=571`, `catalog_projection=15`, `unique_claim=58`, `flyway_schema_history=8` 等）、34 类聚合计数相等、163 行 PII 密文相等、`dashboardDriftFlag=0` |
| M6b | **恢复库目录投影重建一致性校验**<br>`java -cp ... com.yifulu.market.infrastructure.persistence.CatalogProjectionRebuild check`（`DB=p4acc_mysql_dst_test`） | `1c885b41` | `real MySQL` | `03:09:19Z`–`03:09:22Z` | 3.08s | **`0`** | `Report[listings=15, missing=0, different=0, orphan=0]`（零缺失、零差异、零孤儿） |
| M6c | **恢复库重启正式 Spring Boot 宿主供服验证**<br>`java -jar market-app.jar (PORT=18081, DB=p4acc_mysql_dst_test)` + `GET /api/catalog` | `1c885b41` | `real MySQL` + `HTTP` | `03:09:22Z`–`03:09:34Z` | 11.57s | **`0`** | `/api/health` 返回 `UP`（Flyway 幂等跳过 `V1–V8`）；`GET /api/catalog` 返回 **15 条**在售商品 |

---

## 五、本地 MySQL 8.0.31 vs 远端 CI MySQL 8.4 对照与环境阻塞

### 5.1 同 SHA（`1c885b41`）双环境证据对照
| 对比维度 | 本地 MySQL `8.0.31` 一次性实例（Windows） | 远端 CI MySQL `8.4`（`Quality Gate` Run `47252009263`, Linux） | 差异与结论 |
|---|---|---|---|
| **执行时间（UTC）** | `2026-12-04T02:39Z`–`03:27Z` | `2026-12-04T02:29:49Z`–`02:42:31Z`（21/21 steps `success`） | 严格同一 `PINNED_SHA` |
| **MySQL 版本** | `8.0.31` | `8.4` | 两套证据严格分账，未发现 8.0.31 vs 8.4 SQL 兼容差异 |
| **Surefire / Failsafe** | `488/0/0/0` + `74/0/0/0`（28 `*IT`, 5 `assumeTrue` 0 skip） | `488/0/0/0` + `74/0/0/0`（28 `*IT`, 5 `assumeTrue` 0 skip） | 完全一致 |
| **`DashboardQueryBenchmarkMySqlIT`** | `orders=1000 encrypted=true elapsedMs=45 paidOrders=136` | `orders=1000 encrypted=true elapsedMs=16` | 均远低于预算阈值；本地 Windows 多并行负载导致 I/O 偏高 |
| **CLI 加密备份与最小权限恢复演练** | **本地已实证（M4–M6c 全过）** | CI 仅通过 `PiiEncryptionAndBackupIT`，无独立 CLI 演练步骤 | 本地补齐生产形态专用最小权限账号与重启供服实证 |
| **Docker 硬化镜像 `LIVE_MODE=true` 冒烟** | **本地环境阻塞（未执行）** | **CI 通过**：`docker build` + `tools/docker_smoke.py`（`DOCKER_SMOKE_OK` 12/12） | 本地因 Docker Desktop 未运行标为环境阻塞，不冒充本地通过 |

### 5.2 明确记录的环境阻塞与未执行项
1. **本地 Docker 生产硬化镜像冒烟未执行**：本机 Docker Desktop 服务未启动，未在本地执行 `docker build` 与 `tools/docker_smoke.py`（同 SHA 远端 CI Run `47252009263` 已获 `DOCKER_SMOKE_OK` CI 级证据）。
2. **微信小程序自动化模拟器/真机端到端（L5）未执行**：当前仓库无自动化微信开发者工具 E2E 流水线，本轮仅完成 `test:mp-checkjs` 与 Node Mock `wx` 契约/行为单测（另见并行轨道在 `1c885b41` 的 7/15 页人工静态截图渲染检查，属静态检查而非业务闭环 E2E）。
3. **全部真实外部渠道与真实资金交易（L6）未执行**：真实微信支付商户号 0.01 元实付/回调/退款/发货上报、真实对公银行实盘流水、真实快递面单/轨迹供应商、正式微信小程序 AppID 真机实测均按专项边界与 L6 门禁明确不执行。
4. **Findings 实证复现附注（`1c885b41` 同步完成）**：本轮验收审计员在 `1c885b41` 独立临时 worktree 执行了 11 项缺陷实证反例（**11/11 `CONFIRMED`**），其中 `acc-lifecycle-1` 4 项（`F-LC-01/07/05/06`）为真实本地 MySQL `8.0.31:13314` L4-DB 实证，`acc-lifecycle-2` 2 项（`FIND-DEF-01/06`）为持久化 `FileUnitOfWork` HTTP 实证，`acc-roles` 2 项（`F-ROLE-01/03`）与 `acc-lifecycle-3` 3 项（`Finding-I2/I3/H1`）为 `ApiRouter` + `MemoryUnitOfWork` HTTP 实证（详见 [findings.md](./findings.md)）。

---

## 六、`PINNED_SHA` 之后主线变更与增量复验记录（严格独立于 `1c885b41`）

### 6.1 `origin/main@333f0846`（PR `#215`）独立增量复验（`acc-mysql` 实测）
> **隔离声明**：仅在 `333f08463bfc01dbb35253028ad0ec06b080e4a4`（较 `1c885b41` 仅改动 `tools/seed_demo.py` `+3/-2` 行）的独立库 `p4acc_mysql_pr215_test`（本地 MySQL `8.0.31:13313` + Spring Boot `18081`，`BANK_TRANSFER_ENABLED=true`）上执行，不混入 `1c885b41` 基线结果。

| # | 验证项 | SHA | 执行时间（UTC） | 耗时 | Exit | 观测结果 |
|---|---|---|---:|---:|---:|---|
| I1 | 空库 Flyway `V1–V8` + Spring Boot 启动（`BANK=true`） | `333f0846` | `03:09:34Z`–`03:09:45Z` | 11.3s | `0` | `V1–V8` 8/8 `success=1`，`/api/health` 返回 `bankTransfer=true, status=UP` |
| I2 | `tools/seed_demo.py` **首次执行**（`BANK=true`） | `333f0846` | `03:09:45Z`–`03:09:53Z` | 7.73s | **`0`** | 确认 PR `#215` 修复原 `422 BANK_SELF_OPERATED_ONLY`，成功创建自营银行水单样例（`TradeOrder=5`, `PaymentOrder=5`, `PaymentVoucher=1`, `Evidence=21`） |
| I3 | `tools/seed_demo.py` **第二次重跑幂等性检验**（`BANK=true`） | `333f0846` | `03:09:54Z`–`03:09:56Z` | 2.61s | **`1`（新回归）** | 实证暴露新 P2 回归 **`FIND-SEED-01`**（`tools/seed_demo.py:1638` 误挑未付款 `bank_order` 调 `invoice.request` 被服务端正确拒绝 `422 ORDER_NOT_PAID`；业务聚合零污染）；已单独立项修复 |

### 6.2 `1c885b41` 之后至治理收官（`8687e1f7`，共 86 个提交）的变更与增量复验范围说明
> 截至 `2026-12-04T09:05:13Z`，任务 1 全仓可读性治理专项（Wave 0–Wave 4，含 PR `#308` 终期收口）与同期独立缺陷修复共 **86 个提交**（`1c885b41..8687e1f7`）已全部经远端双 CI 与独立复审无 `--admin` 合入 `main`，全仓 `OPEN_PRS = 0`。下表保留原 `#233` 阶段分批登记的增量复验触发项，全部项均已在下节 **§6.3（`FINAL_MAIN_SHA = 8687e1f7`）** 完成实跑闭环复验：

| 变更分组（`1c885b41..8687e1f7` 共 86 提交） | 代表 PR 与合入 SHA | 增量复验结论（详见 §6.3） |
|---|---|---|
| **演示种子工具修复（2 项）** | `#215`（`333f0846`）、`#231`（`0ec91e71`，`FIND-SEED-01`） | **已闭环实证**：`8687e1f7` 上 `BANK=false/true` 双模双跑全 `exit=0` 幂等 + `python-tests` 68/68 |
| **后端核心业务缺陷修复（2 项）** | `#228`（`9320b2af`，`Finding-G1`）、`#255`（`8d7ec0c4`，`F-LC-07`） | **已闭环实证**：`AccountDeletionRefundObligationTest`、`AccountDeletionConcurrencyIT`、新增 **`CheckoutSharedStockIdReservationIT`** 均在本地 MySQL 8.0.31 与 CI MySQL 8.4 全过 |
| **小程序缺陷修复与核心重构（11 项）** | `#220`（`98ac2a99`，`F-MP-01`）、`#225`（`12e767a8`，`F-MP-02`）、`#242`（`1f12f67e`，`F-MP-03/04`）及 `#217/#224/#229/#237/#241/#243/#244/#245` | **已闭环实证**：`test:mp-checkjs` 0 错、`test:fe-all` 466/466、`client-verification.cjs` 46/0 |
| **Web 端缺陷修复与核心/长尾重构（45 项）** | 14 项独立修复 `#232/#252/#253/#266/#267/#270/#272/#273/#281/#283/#285/#288/#296/#298` + 31 项结构重构（`#216/#221/#226/#234/#248`–`#301` 等） | **已闭环实证**：`build_console` PASS、`test:arch` 254 模块 0 违规、`test:fe-all` 466/466、`live-behavioral-e2e` & `SpringMySqlBrowserE2EIT` B001–B011 11/0 PASS |
| **后端 Java 复杂度与强类型视图重构 + Wave 4 收口（25 项）** | `#218/#219/#222/#223/#227/#235/#236/#238/#239/#240/#246/#247/#257/#258/#261/#262/#268/#279/#287/#289/#291/#292/#293/#302/#308` | **已闭环实证**：Surefire 564/0/0/0、Failsafe 29 `*IT` 75/0/0/0、`verify.py` 225/0 零漂移、`readability-ratchet` 66 项 0 违规、`check_delivery` 194/0 |
| **Phase 4.0 基线文档（1 项）** | `#233`（`71a57e7b`） | 纯文档交付，零代码影响 |

---

### 6.3 治理收官主线 `FINAL_MAIN_SHA = 8687e1f7` 全量增量复验实测结果

> **锚定提交（`FINAL_MAIN_SHA`）**：`8687e1f7b06d28f7ecfb58db6ed6f55e7ee01a80`（PR `#308` 合入于 `2026-12-04T09:05:13Z`，`OPEN_PRS = []`，相对 `1c885b41` 共 86 个合并提交）  
> **隔离与清理证明**：本地使用独立一次性 MySQL `8.0.31`（`127.0.0.1:13306`，`--no-defaults --innodb-buffer-pool-size=128M`，`MAVEN_OPTS=-Xmx1536m`，库名 `p4acc_rv_*_test`，零触碰 3306 与生产库，零 H2 冒充）；执行完毕已 `mysqladmin -P 13306 shutdown` 并删除临时 datadir 与归档，复核 `PORT_13306_COUNT=0`。完整日志留存于 `scratch/reverify-8687e1f7-logs/`。

#### 6.3.1 Stage 1 非 MySQL 全集复验（`8687e1f7`，12/12 PASS）
| # | 验证项与执行命令 | SHA | 证据等级 | 执行时间（UTC） | 耗时 | Exit | 关键实测结果（与 `1c885b41` 对比） |
|---|---|---|---|---|---:|---:|---|
| R01 | `python tools/build_console.py` | `8687e1f7` | `build` + `unit` | `09:08:30Z`–`09:08:42Z` | 12.53s | `0` | `npm ci` + `oxlint` 0 错 + `test:finance` + `tsc -b && vite build`（1.37s）输出 `static/console` |
| R02 | `npm --prefix clients/admin-web run test:fe-all` | `8687e1f7` | `unit`（L2） | `09:08:42Z`–`09:09:05Z` | 22.30s | `0` | `verify-fe-architecture` **254 模块 0 违规**（`1c885b41`: 125）、`mp-checkjs` 0 错、行为单测 **`466/466 PASS`**（`1c885b41`: 289/289，+177） |
| R03 | `npm --prefix clients/admin-web run test:mp-checkjs` | `8687e1f7` | `unit`（静态） | `09:09:05Z`–`09:09:05Z` | 0.48s | `0` | 微信小程序全部运行时 JS 0 类型错误 |
| R04 | `python tools/verify.py` | `8687e1f7` | `unit`（L2） | `09:09:05Z`–`09:09:39Z` | 33.80s | `0` | 80 命令 / 116 路径 / 170 Schema，`API_DOCS_GATE_OK`；Core `173/0` + WeChat `42/0` + Round4 `10/0` = **`225/0 PASS`** |
| R05 | 5 份生成契约 `git diff --exit-code` | `8687e1f7` | `build`（契约） | `09:09:39Z`–`09:09:39Z` | 0.03s | `0` | 零漂移 |
| R06 | `python tools/generate_baseline.py --check` | `8687e1f7` | `build`（契约） | `09:09:39Z`–`09:09:39Z` | 0.08s | `0` | `baseline=ok`（`80/116/170/V1–V8/15/17`，契约规模零漂移） |
| R07 | `python tools/check_readability_ratchet.py --base-ref origin/main` | `8687e1f7` | `unit`（静态） | `09:09:39Z`–`09:09:42Z` | 3.41s | `0` | **终态 66 项基线 0 failures**（`1c885b41`: 189；`mini_app_wxss_lines=0`, `java_control_depth=0`, `java_magic_string=0`, `java_method_lines=7`, `java_business_map=5`, `frontend_file_lines=44`, `frontend_component_use_state=10`） |
| R08 | `python -m unittest discover -s verification/python -p "test_*.py" -v` | `8687e1f7` | `unit`（L2） | `09:09:42Z`–`09:10:14Z` | 31.83s | `0` | **`68/68 OK`**（`1c885b41`: 64/64，新增 `#231` `test_seed_demo_idempotency.py` 4 项） |
| R09 | `node verification/js/client-verification.cjs` | `8687e1f7` | `mock`（L2） | `09:10:14Z`–`09:10:15Z` | 1.23s | `0` | **`C001–C046` 46/0 PASS** |
| R10 | `python tools/http_acceptance.py --spawn` | `8687e1f7` | `HTTP`（L3/File） | `09:10:15Z`–`09:10:25Z` | 9.28s | `0` | **`H001–H074` 74/0 PASS**（含 2 次进程重启） |
| R11 | `node verification/js/live-behavioral-e2e.cjs --spawn` | `8687e1f7` | `browser`（L5 Web/File） | `09:10:25Z`–`09:11:19Z` | 54.06s | `0` | **`B001–B011` 11/0 PASS** |
| R12 | `node --test verification/js/fe-mp-ui-invoice-history-193-194.test.mjs` | `8687e1f7` | `unit`（L2） | `09:11:19Z`–`09:11:19Z` | 0.16s | `0` | **`4/4 PASS`**（仍未挂载进 `package.json`/CI，`FIND-GATE-02` 保持 `OPEN`） |

#### 6.3.2 Stage 2 本地隔离 MySQL `8.0.31:13306` 与 CLI 演练复验（`8687e1f7`）
| # | 验证项与脱敏命令 | SHA | 证据等级 | 执行时间（UTC） | 耗时 | Exit | 关键实测结果 |
|---|---|---|---|---|---:|---:|---|
| R13 | **全量构建、单测与 29 个真实 MySQL IT**<br>`MAVEN_OPTS=-Xmx1536m mvn -B -ntp -Pmysql-it clean verify`（`DB=p4acc_rv_market_test`, `ALLOW_TEST_DATABASE=true`, `MYSQL_TEST_PASSWORD=***`） | `8687e1f7` | `build` + `unit` + **`real MySQL`（L4-DB/L4）** + `browser` | `09:11:53Z`–`09:16:20Z` | 266.87s | **`0`** | 8 模块 Spotless Clean；Surefire **115 文件 / 116 执行套件 `564/0/0/0`**（`1c885b41`: 488，+76）；Failsafe **29 `*IT.java` `75/0/0/0`**（`1c885b41`: 28/74；**新增 `CheckoutSharedStockIdReservationIT` 1/0 闭环 `F-LC-07`**；`AccountDeletionConcurrencyIT` 1/0、`SpringMySqlSmokeIT` 1/0、`SpringMySqlBrowserE2EIT` 1/0、全部 5 个 `assumeTrue` IT 均 **0 skip**；`DashboardQueryBenchmarkMySqlIT` `elapsedMs=20`） |
| R14 | **Spring Boot + MySQL 正式宿主冒烟**<br>`python tools/spring_mysql_smoke.py`（`DB=p4acc_rv_smoke_test`） | `8687e1f7` | **`real MySQL` + `HTTP`（L4）** | `09:16:20Z`–`09:16:28Z` | 7.31s | **`0`** | **9/9 `true`**（HikariCP + Flyway + Actuator + BrowserSecurityFilter + Admin Session + Console 静态资源） |
| R15a | **`tools/seed_demo.py` 双跑幂等（`BANK_TRANSFER_ENABLED=false`）**<br>`java -jar market-app.jar (PORT=18080, DB=p4acc_rv_seed_nobank_test, BANK=false)` + `seed_demo.py` × 2 | `8687e1f7` | **`real MySQL` + `HTTP`（L4）** | `09:16:28Z`–`09:16:44Z` | 16.65s | Run1 **`0`** / Run2 **`0`** | Run 1 & Run 2 均 `exit=0`；14/14 样本 ID 100% 一致（`samplesEqual=true`）、`businessAggregateDiff={}`、Run 2 `listingsCreatedThisRun=0` / `categoriesUpdated=0`、`totalSnapshotRows=582`（注：外层观测脚本后置统计 SQL 误写列名 `payload_json` 导致包装器报错，已核查两次 `seed_demo.py` 本体均 `exit=0`） |
| R15b | **`tools/seed_demo.py` 双跑幂等（`BANK_TRANSFER_ENABLED=true`，闭环 `#231` `FIND-SEED-01`）**<br>`java -jar market-app.jar (PORT=18080, DB=p4acc_rv_seed_bank_test, BANK=true)` + `seed_demo.py` × 2 | `8687e1f7` | **`real MySQL` + `HTTP`（L4）** | `09:16:44Z`–`09:17:02Z` | 18.12s | Run1 **`0`** / Run2 **`0`** | **实证闭环 `FIND-SEED-01`**：Run 1 & Run 2 均 `exit=0`（不再触发 `422 ORDER_NOT_PAID`）；16/16 样本 ID 100% 一致（`samplesEqual=true`）、`businessAggregateDiff={}`、Run 2 `listingsCreatedThisRun=0`、`totalSnapshotRows=613`（外层观测脚本同上注） |
| R16a | **加密备份 CLI（`tools/backup_market.py`）**<br>`python tools/backup_market.py --jdbc-url jdbc:mysql://127.0.0.1:13306/p4acc_rv_seed_bank_test --user p4acc_rv_app --password-env DB_PASSWORD(***) ...` | `8687e1f7` | **`real MySQL`** | `09:17:02Z`–`09:17:03Z` | 0.87s | **`0`** | `status=ENCRYPTED_BACKUP_READY`, `encryptedSizeBytes=711996`, `dbEvidenceCount=21`, `evidenceBlobCount=21` |
| R16b | **恢复校验 CLI 负向最小权限门禁（越权账号拒绝）**<br>`python tools/restore_verify.py ... --restore-user p4acc_rv_app`（无豁免） | `8687e1f7` | **`real MySQL`** | `09:17:03Z`–`09:17:04Z` | 0.75s | **`1`（预期拦截）** | `SHOW GRANTS` 门禁精确拒止：`Restore user holds grant outside yifulu_rv_* allowlist` |
| R16c | **恢复校验 CLI 正向最小权限演练（零豁免）**<br>`python tools/restore_verify.py ... --restore-user yifulu_restore_drill --temp-schema yifulu_rv_p4acc_pos_restore_verify_test` | `8687e1f7` | **`real MySQL`** | `09:17:04Z`–`09:17:06Z` | 2.02s | **`0`** | `status=RESTORE_VERIFIED`, `totalSnapshotRows=613`, `decodedAggregates=613`, `encryptedRows=168`, `verifiedEvidenceBlobs=21`, `manifestChecksumsVerified=true`；复核 `SHOW DATABASES LIKE 'yifulu_rv_%'` 为空 |
| R17 | **全栈交付总门禁**<br>`python tools/check_delivery.py --require-results --require-browser --require-spring-mysql-browser` | `8687e1f7` | 聚合门禁 | `09:17:06Z`–`09:17:50Z` | 43.58s | **`0`** | **`passed=194, failed=0`**（`1c885b41`: 185/0，+9；784 观测点、98 场景、`API_DOCS_GATE_OK`） |

#### 6.3.3 `FINAL_MAIN_SHA = 8687e1f7` 本地 MySQL `8.0.31` vs 远端 CI MySQL `8.4` 对照
| 对比维度 | 本地一次性 MySQL `8.0.31:13306`（Windows） | 远端 CI `Quality Gate` Run **`47303238471`**（Job `144939740364`, `mysql:8.4`, Linux） | 结论 |
|---|---|---|---|
| **代码 SHA 与时间（UTC）** | `8687e1f7b06d28f7ecfb58db6ed6f55e7ee01a80`（`09:08Z`–`09:17Z`） | `8687e1f7b06d28f7ecfb58db6ed6f55e7ee01a80`（`09:05:19Z`–`09:14:40Z`, 21/21 `success`） | 严格同一 `FINAL_MAIN_SHA` |
| **Surefire / Failsafe** | `564/0/0/0` + `75/0/0/0`（29 `*IT`, 5 `assumeTrue` 0 skip） | `564/0/0/0` + `75/0/0/0`（29 `*IT`, 5 `assumeTrue` 0 skip） | **100% 一致，0 失败 0 跳过** |
| **`DashboardQueryBenchmarkMySqlIT`** | `orders=1000 encrypted=true elapsedMs=20 paidOrders=136` | `orders=1000 encrypted=true elapsedMs=18 paidOrders=136` | 无性能退化（均远低于阈值） |
| **交付总门禁 `check_delivery`** | `passed=194, failed=0`（`require_results=true`） | `passed=194, failed=0`（`require_results=true`） | 完全一致 |
| **CLI 加密备份与最小权限恢复** | **本地已实证（R16a–R16c 全过，613 聚合 / 168 密文 / 21 证据）** | 由 `PiiEncryptionAndBackupIT` 覆盖 | 本地补齐生产最小权限演练实证 |
| **Docker 硬化镜像 `LIVE_MODE=true` 冒烟** | 本地环境阻塞（Docker Desktop 未启动） | **`DOCKER_SMOKE_OK`（`passed=12, failed=0`）** | 远端 CI `8687e1f7` 通过，不冒充本地执行 |

> **增量复验结论**：`1c885b41 → 8687e1f7` 全部 86 个治理与修复提交经本地 MySQL 8.0.31 与远端 CI MySQL 8.4 双全集复验 **零回归**，且自动化验证覆盖规模显著增强（Surefire 488→564、Failsafe 28/74→29/75、FE 289→466、Python 64→68、交付门禁 185→194、可读性棘轮 189→66）；但核心 P0 L4 全栈业务链空白、微信小程序 L5 自动化实测空白及全部 L6 外部真实渠道与业务方拍板门禁均保持诚实原状，等待 Phase 4.1 / 4.2 / L6 推进。
