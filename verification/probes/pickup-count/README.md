# #106 商家页自提点计数对照

## 2026-11-30 百万行实测

MySQL 8.4.13 独立实例，100 万行 aggregate_snapshot，其中 10 万个自提点、9 万个 ACTIVE，与 DB-00 的 8.0 百万档同量。Windows 22631、20 个逻辑核、约 31.7 GiB RAM；InnoDB buffer pool 256 MiB。JDK 17.0.12，固定堆 384 MiB，JVM 可用处理器数 2。工作区生产基线为 `50986895e5ec9b44783fd92b693c9b6cea5626a9`。下表为每次完整调用的结果。共 48 个正式样本，另有 12 个预热样本。原始样本、执行顺序、逐商户计数和环境记录见 [mysql84.json](mysql84.json)。

| 场景 | 路径 | n | SELECT | 返回行 | 检查行 | 耗时中位 [最小, 最大] ms | 分配中位 MiB |
|---|---|---:|---:|---:|---:|---:|---:|
| page | legacy | 8 | 901 | 90000 | 100000 | 4739.806 [2860.915, 5868.481] | 2279.5665 |
| page | countByMerchant | 8 | 1 | 3 | 318 | 4.485 [1.546, 5.527] | 0.0188 |
| hot | legacy | 8 | 901 | 90000 | 100000 | 5043.006 [3622.015, 5804.613] | 2280.1805 |
| hot | countByMerchant | 8 | 1 | 3 | 45112 | 181.518 [114.507, 229.640] | 0.0189 |
| zero | legacy | 8 | 901 | 90000 | 100000 | 4381.363 [3209.836, 5716.730] | 2279.5663 |
| zero | countByMerchant | 8 | 1 | 0 | 0 | 2.062 [1.308, 2.416] | 0.0174 |

普通页逐商户结果为 m1=79、m2=103、m3=104；热点页为 m0=40,375、m2=103、m3=104；零匹配返回空 Map。每次的旧、新、独立 SQL 三方计数一致。旧路径在 900 个满页后还要读取一次空页，三种场景都解密 90,000 行。新版热点页同样只向 JVM 传 3 行，但数据库检查 45,112 行，中位耗时 181.518 ms，明显高于普通页的 4.485 ms。线程分配约 2,280 MiB 是一次调用期间的累计分配量，单次存活堆可小于该值。

## 对照设计

对照的是商家页补全中的自提点计数。旧路径取自 `fe5058d` 的 `ResourceQueryService`，使用同一个 `tx.query(PickupPoint, ACTIVE, cursor, 100)` 循环，解密、解码、判断 enabled 和本页商户，再按商户累加 Integer。新路径直接调用本 PR 的 `tx.countByMerchant(PickupPoint.class, merchantIds, "ACTIVE")`。两个 Map 在计时结束后按键逐项比较独立 SQL 预期，允许未命中商户缺省为零，检查不会把键错配的相同总数算作通过。

夹具来自 #104 固定提交的 `measure.py`，复用其随机种子、所有聚合类型、热点比例、V1–V4 索引和 AES-GCM 加密数据。两条路径对同一份已装载的数据只读。用 `confirmed80.json` 核对百万档规模和 ACTIVE 自提点数；其中候选 SQL 的单独耗时没有拿来充当新版 Java 样本。`WindowProbe.java` 提供了调用线程分配量的测量方法。三个场景各含 3 个页面商户 ID。

- **page** 包含 m1、m2、m3。
- **hot** 用头部商户 m0 替换 m1，保留 m2、m3。
- **zero** 是非空 ID 集合，三个 ID 均没有自提点。空集合短路另由集成测试覆盖。

同一 JVM、同一 Hikari 池（上限 1，无寿命轮换）、同一物理连接，均通过 `JdbcUnitOfWork.readOnly` 的 RR 事务。探针在开始和结束核对连接 ID；只读测量阶段无并发写入。每组预热两对 AB/BA 并丢弃。正式采样中，每一对包含紧邻的旧、新各一次，奇偶轮交换先后，同时轮换三个场景的起始位置。没有人为驱逐操作系统或 InnoDB 缓存，也没有在两条路径之间显式触发 GC。

| 指标 | 采集边界 |
|---|---|
| SELECT、返回行、检查行 | 独立观察连接读取工作线程的 Performance Schema `statement/sql/select` 计数差。包括所有业务分页与最后的空页；事务设置、rollback、监测 SQL 不计入。检查行为 MySQL 语句级统计，和传给 JVM 的结果行分开。 |
| 耗时 | `System.nanoTime()` 包围整个 `db.readOnly`，含借还池、事务设置/结束、JDBC、解密/解码、Java 聚合；装载、oracle、读取计数器、结果对比及输出均在计时区外。 |
| 分配 | 同一调用线程的 `ThreadMXBean.getCurrentThreadAllocatedBytes()` 差值，单位 MiB（2²⁰ 字节）；不含其他线程或服务端内存。每次的纳秒与字节数保存在 JSON。 |

## 跨块回归

`market-app/src/test/java/com/yifulu/market/verification/PickupCountIT.java` 使用 LinkedHashSet，按序放入 page、199 个缺失 ID、other，共 201 个。前 200 个中只有 page 命中 2 个 ACTIVE；第二块只有 other，命中 1 个。夹具还含 page 的停用点、页外商户的启用点。断言对完整 Map 作相等检查，漏掉任一块都会失败。另断言空输入结果为空。

生产入口 `ResourceQueryService.enrichMerchants` 用 LinkedHashSet 收集当前页面的商户 ID。`JdbcQueries.countByMerchant` 直接 `List.copyOf(merchantIds)`，随后以 `start += 200` 切 subList，按下标绑定 IN 参数。收集计数使用的 HashMap 只影响结果遍历顺序。定向 `PickupCountIT` 在独立 MySQL 上执行 1 项，失败、错误、跳过均为 0。

## 复跑

依赖为 JDK 17、Python 3（PyMySQL、cryptography、psutil）、本地 MySQL 8.4 服务端及客户端。默认从本机 Maven 仓库只读加载 Connector/J 9.7.0、HikariCP 6.3.3、slf4j-api 2.0.18；可用 `--m2` 指向其他本地仓库。运行 `--maven` 时需要项目的 Maven 测试依赖。在仓库根目录执行，以下变量分别指向 MySQL 安装根目录和 Maven 可执行文件。输出使用新文件名。

```powershell
# 浅克隆缺少固定的 DB-00 夹具对象时执行
git fetch origin refs/pull/104/head
python -B -X utf8 verification/probes/pickup-count/run.py --mysql-home "$env:MYSQL_HOME" --maven "$env:MAVEN_EXE" --output pickup-rerun.json
python -B -X utf8 verification/probes/pickup-count/summarize.py pickup-rerun.json
```

脚本新建临时 datadir、生成临时口令及密钥、仅监听回环，确认 datadir 后执行迁移并装载数据；没有外部数据库地址参数。`--maven` 在装载之前用同一临时服务另建测试库。省略此选项可单跑性能探针。`--rows 10000 --pairs 2` 可用于冒烟，默认参数为 100 万行、每场景八对正式样本。结果文件仅在全部断言通过并关闭实例后落盘。

## 适用范围

比较覆盖生产 JDBC 计数路径。商家授权和分页、Storefront 组装、HTTP、序列化、网络并发不在计时范围。三种场景每次只有一块 IN 参数；201 个商户的功能由跨块测试验证。数据是分布固定的合成快照，密钥与 IV 每次随机生成。八个热态样本可看波动与相对开销，无法估计生产 P95/P99 或容量上限。

当前复跑使用受测提交自带的 DB-00 生成器，以兼容新增的投影列；输出包含该提交和基础设施子树。历史报告仍绑定当时的生成器。每次复跑在同一实例以同一批数据交替运行旧、新计数并与独立 SQL 核对。
