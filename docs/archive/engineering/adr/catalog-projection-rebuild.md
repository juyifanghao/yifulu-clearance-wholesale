> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# MySQL 目录投影历史迁移与数据核对

## 范围与可复核的反例

基线 fe5058d 的 V2 只创建 catalog_projection。CatalogQueryService.catalog 的第一个查询从投影分页取 listing_id。仅含 V1 快照的商家即使有已发布商品，升级后也可能得到空页。V2 至 V4 期间已经形成的缺行也需要修复。

ListingLifecycleCases 的新建路径给 listing、target、stock 相同的 ID。CoreVerification.T114 保存了另一种受支持的历史语义：批发 listing-2 引用 offer-2，缺省 stockId 时引用 offer-2 的库存。CatalogQueryService 和 CheckoutCases 按 Listing 引用读库存和商品。历史与现行契约足以支持修复反向关联，实际生产异键行数须在副本上核对。此次不新增库存共享或跨商家销售功能。

## 分阶段切换

1. 在恢复副本上执行 V1 至 V4 的原始迁移。按 Listing 的 scene、merchant_id、aggregate_state 分组记录行数，另记现有投影行数、缺行和孤儿。记录备份标识和应用提交。选取批发和清仓、发布和下架、冻结商家、过期以及同键和异键样本。
2. V5 以一次 MySQL 8 原子 ALTER 添加带默认值的库存与目标引用和反查索引。已发布的 V1 至 V4 校验和保持原值。旧读取可继续使用既有列。停止旧写实例及后台任务，待在途事务结束后迁移，再启动新写实例；混合写版本会让旧节点按 listing_id 更新错误记录。
3. V6 从权威快照按 listing_id 分页重算所有行，缺省 stockId 使用 Listing 自身的兼容规则。每个被引用的商家通过 JDBC 快照 mapper 解密并验证信封及 ID。五类来源先检查 payload 格式版本，再将快照版本、归属、所有者和状态与元数据比对。挂牌的价格、毫秒到期及库存可用量取自类型和归属匹配的目标与库存。PUBLISHED 挂牌必须有与当前目标版本相同的审核版本。解密失败、元数据不符、引用缺失或审核版本冲突时，check 与 rebuild 都失败。异常终止并回滚。投影孤儿可由重建移除，权威快照、唯一认领、订单及事件均不做变更。
4. 重建在一个事务中分批读取，先锁定相关聚合的主键范围，阻止并发快照更新或插入覆盖重建结果。维护窗口按恢复副本实测的事务时间、undo 空间和锁等待选取；一个事务内的分页不缩短持锁时间。只读 check 使用一致性快照。回滚失败时保留首因，附带回滚与清理异常，终止连接；该连接不会恢复自动提交。正常写入按商家、stock_id 或 scene/target_id 同事务维护投影。普通 Listing 状态变更保留库存与商家并发写入的值。
5. 只在核对通过后切流。若 V5 完成而 V6 中止，保留原投影和快照，查明失败来源，用恢复副本验证后按 Flyway 历史处理失败记录并重试。回退写程序前继续停写；任何旧版写入（包括同键新增）或部分恢复都要求再次离线切换。停止并排空所有写实例及任务，执行下文 CatalogDatabaseMigration，确认全量 check 的三项差异为零后再启动新实例。普通 Flyway 重启及 ready=true 均不能代替此次核对。禁止以回放交易命令生成目录。

## 核对与验收

迁移前可在已有投影的 V2–V4 库运行下列只读 SQL。V1 库只运行第一条。

```sql
SELECT merchant_id, aggregate_state, COUNT(*) FROM aggregate_snapshot
WHERE aggregate_type='Listing' GROUP BY merchant_id,aggregate_state;
SELECT COUNT(*) AS missing FROM aggregate_snapshot l LEFT JOIN catalog_projection p
ON p.listing_id=l.aggregate_id WHERE l.aggregate_type='Listing' AND p.listing_id IS NULL;
SELECT COUNT(*) AS orphan FROM catalog_projection p LEFT JOIN aggregate_snapshot l
ON l.aggregate_type='Listing' AND l.aggregate_id=p.listing_id WHERE l.aggregate_id IS NULL;
```

扩表后用 CatalogProjectionRebuild 的 check 模式逐行比较键、场景、状态、库存、价格、到期、标题、SKU、SPU、类别及销售模式；独立统计 missing、different、orphan。rebuild 后三项都应为零，两次运行的第二次应无修复。通过应用目录及关键词、商家、场景与分页查询核对样本的可见性，暂停/下架/过期商品应按原契约隐藏。核对报告只需计数及待追查的记录标识，勿归档 payload 或密钥。

真实 MySQL 验收以有数据的 V1 为起点；覆盖历史缺省 stockId、同键对照、异键来源更新、目标类型/归属隔离、坏引用回滚、投影漂移与孤儿修复、重复重建。V4 的正常 Listing 并发保护沿用 MySqlVerification.M014。此设计不证明生产库存在异键，也不以本机数据量估算上线窗口。

同一目标有多个挂牌时，卖家改价及内容修订须先下架其他已发布引用。命令在目标锁内分页检查商家的已发布挂牌快照，包含投影缺行的引用。剩余的同键挂牌按原流程重新送审；其他挂牌须经各自的重提和审核。批发与清仓审核锁定相同目标，包含使用不同库存键的挂牌。公开分页、详情及详情中的同 SPU 列表会过滤过期审核版本。重建仅修复可由一致来源确定的派生行；商家归属、审核版本和交易资金事实有争议时，保留原始数据，凭权威记录人工核实后再核对。

## 操作入口

使用与待核对库对应版本的应用包。通过现有凭据注入机制提供 JDBC_URL、DB_USER 和 DB_PASSWORD。与应用一致地注入 LIVE_MODE、PII_KEYS、PII_ACTIVE_KEY_ID、PII_ALLOW_PLAINTEXT_READ 及开发环境派生密钥所需的 PICKUP_SECRET。仅 SELECT 账号可使用服务端预编译执行 check。以下命令中替换应用包路径即可。check 有差异时以非零状态退出，rebuild 打印修复前的差异计数。

```sh
java -Dloader.main=com.yifulu.market.infrastructure.persistence.CatalogProjectionRebuild -cp market-app/target/market-app-2.1.0-candidate.jar org.springframework.boot.loader.launch.PropertiesLauncher check
java -Dloader.main=com.yifulu.market.infrastructure.persistence.CatalogProjectionRebuild -cp market-app/target/market-app-2.1.0-candidate.jar org.springframework.boot.loader.launch.PropertiesLauncher rebuild
```

Spring 启动使用 Flyway 自动执行 V5 SQL 与 V6 Java 迁移。只执行 SQL 的部署由 V5 建立一条 generation=1、ready=false 的迁移记录。非 Spring 的 RuntimeWiring 在启动时完成待办重建；直接构造 JdbcUnitOfWork 的调用在第一次 readCatalog 或 transact 前完成同一事务。空库直接标记完成，存量库先核对并修复。并发启动在迁移记录上串行，重跑 V5 保留已有标记，失败时业务回调不会执行。只读快照恢复验证仍可在升级前运行。Flyway 失败时先核对已应用迁移的校验和与实际结构，修复坏引用须有权威备份或业务凭证。确认只需清理失败的 V6 记录后，对同一迁移位置执行 Flyway repair，再重启迁移。V6 可重复执行。新 JDBC 实例即使读到 ready=true，也会探测反查键为空的旧格式行，并在进入业务回调前要求离线切换。探测仅识别这类旧写痕迹，其他覆盖或缺行仍由切换命令全量核对。密文和备份完整性沿用恢复流程。

### 历史版本切换

在停止旧写入、恢复旧库后，用**新版本**打包的应用运行以下命令，然后再由目标版本打开 JDBC。这个独立主类不启动 Web 服务，同样接受 JDBC_URL、DB_USER 和 DB_PASSWORD。它调用实际 MarketFlywayMigrator 完成旧库识别、V5 扩表和 V6 重建，并再次核对数据。若旧快照导入了已经标记完成的目标库，它也会修复核对到的漂移。因此历史 pair 在旧写端关闭与新读端构造之间执行这一条即可。已启用 Flyway 历史的库须使用其对应迁移文件；部分数据导入后应重新执行切换命令再放流。

```sh
java -Dloader.main=com.yifulu.market.app.spring.CatalogDatabaseMigration -cp market-app/target/market-app-2.1.0-candidate.jar org.springframework.boot.loader.launch.PropertiesLauncher
```

直接执行 V*.sql 的 CI 与探针可继续按数字版本顺序安装到 V5，再构造 JdbcUnitOfWork。只持有旧 V1–V4 DDL 的目标库应先执行上述切换命令。后台核对使用的 JVM 实例必须对应当前库，不应在持有旧连接或存活写实例时替换数据库。
