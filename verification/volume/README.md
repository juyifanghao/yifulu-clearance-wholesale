# 生产规模数据量与 SQL 成本基线工具使用说明

本目录（`verification/volume/`）提供**不修改任何产品源码**的生产规模数据生成、MySQL `performance_schema` SQL 成本探针与全路径基准复测工具，用于阶段 0 现状基线采集及阶段 2 重建后的同口径复测。

---

## 1. 目录结构与技术选型理由

| 文件 | 作用 |
|---|---|
| `profiles.json` | 声明式数据分布与固定随机种子（`seed=20261205`），包含 `smoke`、`10k`、`100k`、`1m` 四档配置 |
| `java/.../VolumeProfile.java` | 配置文件加载器 |
| `java/.../VolumeDatasetFactory.java` | 确定性领域聚合工厂（严格调用生产聚合构造器校验业务不变量） |
| `java/.../VolumeDataGenerator.java` | MySQL 批量数据生成器（均匀分布 + `Shipment` 单线程顺序写入确保 `updated_at_ms DESC` 跨次严格可复现） |
| `sql_probe.py` | 基于 `performance_schema.events_statements_summary_by_digest` 的 SQL 成本探针、跨库污染/非零下界/防吞语句护栏 |
| `run_volume_baseline.py` | 一键编排脚本：编译生成器 → 重建隔离库 → 灌数 → 启动 Spring Boot → 全路径多轮测量与语义断言 → 采集 `EXPLAIN` → 输出 JSON |
| `test_probe_selfcheck.py` | 5 项探针自证脚本（白名单、漂移与零下界报警、防吞 `SELECT` 哨兵、真实 `/api/me` ×5 一致性、故意漏过滤触发污染报警与恢复验证） |
| `results-10k.json` / `results-100k.json` | 10k 档与 100k 档实测原始 JSON 结果（含 `explainWatermark`） |
| `BASELINE.md` | 现状基线分析报告与源码定位 |

### 为什么生成器选 Java、探针与编排选 Python？
- **数据生成器选 Java**：可直接复用构建产物中的真实生产类（`MarketFlywayMigrator`、`RecordJsonCodec`、`AggregateEnvelopeCipher`、`SecurityAdapter`、`JdbcUnitOfWork`、`Repository.save` 及全部 `market-domain` 聚合类），确保每条数据都经过真实的 AES-256-GCM 信封加密、AAD 绑定、`catalog_projection` 和 V7/V8 `dashboard_*_fact` 同步投影，**绝不手写 SQL 绕过加密或投影**；同时利用 Java 17 AES-NI 硬件加速，100k 档（101 万聚合行，含 7.5 万条顺序写入包裹）仅需约 143 秒即可灌完。
- **探针与编排选 Python**：直接调用标准库 `urllib` 与本机 `mysql` CLI 查询 `performance_schema`，零额外第三方依赖，易于维护和复用。

---

## 2. 前置条件与安全约束

1. **已构建 Spring Boot fat-jar**：
   ```powershell
   & 'D:\develop\Maven\apache-maven-3.8.8\bin\mvn.cmd' -B -ntp package
   ```
   确认生成 `market-app/target/market-app-2.1.0-candidate.jar`。
2. **MySQL 8.0 实例运行中**（`127.0.0.1:3306`），且 `performance_schema = ON`。
3. **严禁硬编码密码**：通过环境变量 `MYSQL_PWD`（或 `DB_PASSWORD`）传入数据库密码：
   ```powershell
   $env:MYSQL_PWD = '<你的本地 MySQL 密码>'
   ```
4. **隔离库硬护栏**：生成器与编排脚本仅允许操作名称严格精确匹配 `\Ayifulu_phase0_volume_[a-z0-9_]+_test\Z` 的隔离测试库（默认 `yifulu_phase0_volume_main_test`），拦截末尾换行与注入串，绝不读写或删除同机其他库；绝不执行 `SET GLOBAL` 或开启 `general_log`。
5. **独占端口与临时目录**：默认占用端口 `18086`，所有编译产物、密钥、日志与 manifest 均写入已 `.gitignore` 的 `runtime-data/phase0-volume-baseline/`，不污染 Git 工作区。

---

## 3. 执行步骤

### 3.1 运行 5 项探针自证（约 20 秒）
验证库名白名单、漂移与全零 SQL 下界报警、防误配 `HOUSEKEEPING_PREFIXES` 吞语句哨兵、真实 `/api/me` ×5 SQL 一致性，以及故意去掉 `SCHEMA_NAME` 过滤时的跨库污染报警与恢复：

```powershell
$env:MYSQL_PWD = '<你的本地 MySQL 密码>'
python verification/volume/test_probe_selfcheck.py
```

### 3.2 快速冒烟测试（`smoke` 档，约 25 秒）
```powershell
python verification/volume/run_volume_baseline.py `
  --profile smoke `
  --db-name yifulu_phase0_volume_main_test `
  --port 18086 `
  --read-repeats 3 `
  --write-repeats 5 `
  --drop-after `
  --output runtime-data/phase0-volume-baseline/results-smoke.json
```

### 3.3 复测 10k 档与 100k 档基线
```powershell
# 10k 档（约 1 分钟，占盘 ~169 MiB）
python verification/volume/run_volume_baseline.py `
  --profile 10k `
  --db-name yifulu_phase0_volume_main_test `
  --port 18086 `
  --read-repeats 5 `
  --write-repeats 20 `
  --drop-after `
  --output verification/volume/results-10k.json

# 100k 档（约 10 分钟，占盘 ~1.54 GiB，含 9 万自提点）
python verification/volume/run_volume_baseline.py `
  --profile 100k `
  --db-name yifulu_phase0_volume_main_test `
  --port 18086 `
  --read-repeats 5 `
  --write-repeats 20 `
  --drop-after `
  --output verification/volume/results-100k.json
```

### 3.4 常用可选参数说明
- `--base-time-utc <today-utc|profile|ISO-8601>`：默认 `today-utc`（自动取运行当日 UTC `00:00:00Z`），确保数周/数月后的阶段 2 复测中 `7d`/`30d` 看板窗口、Session 与清仓批次均保持有效非空；实际采用的锚点会写入 `results-*.json` 的 `baseTimeUtc`。
- `--reuse-db --skip-writes`：若需在同一批已生成数据上多次复测只读路径，首轮去掉 `--drop-after`，后续复用库时**务必同时传 `--skip-writes`**，防止写路径（`checkout.preview`/`order.place`）持续累加订单与回执导致后续扫描行漂移。
- `--app-xmx 1g` / `--gen-xmx 1536m`：可按本机并发内存压力调整 JVM 堆上限（默认 `1g` / `1536m`）。

### 3.5 关于 1M 档
1M 档预计需要 **15–20+ GiB** MySQL 磁盘空间，请仅在数据盘剩余空间 ≥ 35 GiB 且无并发重负载的独立机器上执行 `--profile 1m`。

---

## 4. 防干扰、防污染与防假绿机制

1. **后台任务静默**：启动 Spring Boot 时传入 `--market.jobs.delay=86400000` 并等待 `wait_quiescent` 确认启动期首轮 `JobRunner.tick` 完成后再开测；同时设置 `DB_POOL_MIN_IDLE=1`，避免 HikariCP 30s housekeeper 扩池触发额外驱动握手 SQL。
2. **探针零自污染**：`MySqlDigestProbe` 执行 `mysql` CLI 时不指定默认库（无 `-D` 参数），因此探针自身执行的 `TRUNCATE` 与 `SELECT ... FROM performance_schema...` 的 `SCHEMA_NAME` 均为 `NULL`，天然与 `yifulu_phase0_volume_*_test` 隔离。
3. **双重污染拦截**：SQL 端强制 `WHERE SCHEMA_NAME = '<target_db>'`；Python 端解析返回行后再次逐行断言 `row.schema_name == target_schema`，一旦发现任何非目标库或 `<NULL>` 语句立即抛出 `ProbeContaminationError`。
4. **非零下界与防吞语句哨兵**：`MySqlDigestProbe` 初始化时即校验 `HOUSEKEEPING_PREFIXES` 不吞业务 SQL 哨兵；`assert_repeat_sql_consistent` 强断言 `min(business_sql_count) >= 1`、`min(rows_examined) >= 1` 且 `min == max`，杜绝全 0 假绿。
5. **全路径语义断言**：全部 29 条路径均对响应体做业务语义断言（商家/供应商数量、满页与翻页游标、`orderId`/`supplierId`/类目匹配、看板窗口单调非空、自提点精确数量、旧发票 `history` 归档凭证存在、写命令 `txOutcome == COMMITTED`），防止路径退化或空结果静默放行。
