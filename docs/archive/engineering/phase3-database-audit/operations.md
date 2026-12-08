> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# PR-DB-00 独立复审 · 事务、迁移、恢复与生命周期

审计基线为 2026-11-30 的 `fe5058d4ff692cd088a3454bac2ae4ee85d04d74`，tree 为 `7120dee0fd056720ca15a1f8a5493548733064d1`。本报告适用于该提交的 MySQL 后端。**建议将独立审计基线交付，将生产恢复放行挂在 G1、G2 和实量演练上。** 同一提交上的历史工程验收仍有价值。当前存在一个会让文档规定的恢复账号在建库前失败的问题，另一个反例会使含有版本矛盾的恢复库得到成功标记。

| 编号 | 优先级与触发条件 | 可观察后果 | 本轮证据 |
|---|---|---|---|
| G1 | P1，MySQL 8.0.31，按恢复工具说明为库名前缀中的下划线作字面转义 | 合法、受限的演练账号被拒，恢复流程未进入建库 | 实际客户端、授权、加密包和恢复 CLI |
| G2 | P1，准备用恢复成功标志开放业务写入 | 物理版本与快照版本不一致也可得到 `RESTORE_VERIFIED`，后续正常 CAS 写可能持续冲突 | 实际加密备份、独立库导入、Java 校验器 |
| F1 | P2，接管手工执行过迁移的旧库 | 二级索引同名错列或历史缺号都获准按 V4 接管 | 对真实元数据分别调用接管判定 |
| F2 | P1，前提是旧写实例或工具仍能访问已升级快照 | 一次普通重写会丢弃未知字段并把版本标识写回 2 | 实际 JDBC；既有单写 ADR 已给出上线控制 |
| E1/E2 | P2，认领写入异常或连接池拥塞 | 完整性错误可能误报业务冲突；借连接超时走通用服务端错误 | 实际 MySQL、Hikari；HTTP 码由源码映射 |
| H1 | 容量与治理缺口，随会话、回执、附件累计显现 | 业务到期仍占库；仅凭行龄清理会破坏幂等、追溯或历史恢复 | 源码、SDD、已有归档及本轮未引用文件样本 |

## 证据定位与复跑

源码根 `C:\Users\Profe\.codex\worktrees\phase3-db-audit\yifulu-clearance-wholesale`。下文 Java 文件使用以下目录定位，行号均为固定提交。SQL 和 Python 使用根目录相对路径。

| 简写 | 目录 |
|---|---|
| P | `market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/` |
| J | `market-infrastructure/src/main/java/com/yifulu/market/infrastructure/json/` |
| S | `market-app/src/main/java/com/yifulu/market/app/spring/` |
| A | `market-app/src/main/java/com/yifulu/market/app/` |
| C | `market-case/src/main/java/com/yifulu/market/cases/` |
| T | `market-trigger/src/main/java/com/yifulu/market/trigger/` |
| IT | `market-app/src/test/java/com/yifulu/market/` |
| V | `verification/java/com/yifulu/market/verification/` |

在 Windows PowerShell 执行本轮探针的命令如下。需要 JDK 17、Python 3.11、MySQL 8.0.31 工具和脚本开头列出的本地 Maven 依赖。探针按固定 HEAD 检查已跟踪文件，直接 javac 编译所需类；在产物目录建立唯一临时目录，启动仅监听回环的独立 mysqld，校验 datadir 和库名后运行。账号、密钥均为本轮生成。数据库及明文临时材料在结束时清除。

```powershell
Set-Location -LiteralPath 'G:\develop\1688-platform\artifacts\phase3-db-00'
python -B operations_probe.py
```

证据文件为同目录的 `operations_probe.py`、`OperationsProbe.java`、`operations-result.json`。结果文件 SHA-256 为 `2bfa046928ce41a805fbfa60fac741cb00ba0aad2e1ae0360600c2ef9a4065f1`。最终运行记录 18 条通过的具名断言，含按预期出现的故障。MySQL 真实执行了锁竞争、会话、DDL、导出、导入及授权检查；Java 端调用固定源码。两条会话快照、一个无引用文件、单机本地磁盘，池上限 2、借用期限 400 ms、锁等待 1 s。未启动 HTTP 宿主，未运行 Maven、共享构建或生产命令。早期探针因裁剪环境后缺少用户目录而在 CLI 初始化阶段退出，最终运行使用独立临时用户目录。

**历史验收对照。** prior 目录为 `G:\develop\1688-platform\artifacts\phase2-handoff\pr05\fe5058d4ff692cd088a3454bac2ae4ee85d04d74`。已核对《验收报告.md》3、20–30、38–50、63、74–80、82–98 行；`verified-gates.json:38–57` 为 Surefire 287、MySQL Failsafe 47，失败、错误、跳过均为 0。重新计算其 MySQL 运行清单 SHA-256，与第 40 行一致（`253ae678089c75447f306c8a36b999c1d2c2ec226fe1d0dbd972270ea3d6c6dc`）。相邻 `../mysql-upgrade/runs/9707e11-fe5058d-cq80yd4c/checks.json` 实数 31 个 true，覆盖清退旧会话、拒旧写且行不变、恢复逐行比较、单新版写入和历史回执。以上是历史执行证据，本轮另行运行的范围见 JSON。未逐个重验 334 项，也未由历史合成渠道推断真实资金、RPO 或 RTO。

## E　事务、锁、错误与连接池

- **写入边界。** `P/JdbcUnitOfWork.java:48–96 transact` 每次借一连接，关闭自动提交，使用 RC。事务回调内的运行时异常或 Error 回滚；业务正常返回后提交。`P/JdbcQueries.java:19–36 selectById` 仅显式锁读取追加 `FOR UPDATE`；普通 find 和 query 不能充当排他锁。`P/JdbcRepository.java:29–52 save` 插入要求初始版本 0，更新按类型、ID、预期版本匹配一行，再以同连接执行 `P/JdbcCatalogProjection.java:18–32 sync`。审计/回执见 `C/CaseSupport.java:128–159,182–190`，Outbox 由适用业务路径调用 `emit:209–213`。验收断言应检查输方库存、回执、认领、投影均无半提交。既有 `V/MySqlVerification.java:52–90,139 起` 覆盖状态及认领回滚、陈旧 CAS、第二项库存失败。
- **锁序与快照。** `C/CheckoutCases.java:46–57,244,288–289` 可定位用户锁、挂牌排序与按 stockId 锁库存；只覆盖对应路径。prior BIZ-010 已验选定竞争场景，`IT/Phase2Pr01ConcurrencyIT.java:55–69` 和 `IT/Phase2Pr02SnapshotIsolationIT.java:43–45,136` 有真实并发约束。目录 ADR `docs/engineering/adr/catalog-read-snapshot.md:7,16–25` 要求搜索、组装在同一快照；`P/JdbcUnitOfWork.java:99–123 readCatalog` 用只读 RR，结束 rollback。独立断言在读事务第一次查询与第二次查询之间由另一事务提交修改，旧读一致，新的读事务看到修改。
- **死锁、超时与提交未知。** 1213 按异常原因链检测，总尝试最多 3 次，前两次回退 15/30 ms；回调异常分支的退避发生在连接归还之前。1205 映射为可重试冲突，UoW 自身不重跑。探针两事务反序锁 a/b，两者最后提交、回调合计执行 3 次、胜出认领共 2 行。另一次在超时前先插入标记，断言回调 1 次、底层 1205、标记 0 行。`IT/EvidencePublicationIT.java:169–210,374–379,450` 分别涉及丢提交回执、合成 1213 和真实 1205。commit 抛 SQLException 走外层分支，普通通信异常不会获得“已回滚”证明。`C/CaseSupport.java:147–159` 自动回查仅捕获特定业务异常；对提交结果未知者应以原键、原指纹和当前权限回查。不得换新单号重发资金。`C/WechatShippingSyncCases.java:145–159` 外呼与最终落库分段；`C/EvidenceCases.java:54–83,99–122` 在文件发布后的异常路径锁用户查证，不确定时保全文件。双事务探针没有切断真实网络，也未枚举所有业务锁序。
- **E1·错误归因。** `P/JdbcUnitOfWork.java:154–164 sqlError` 将 SQLState 23 类映射为约束冲突；1213/1205 保留 cause。`P/JdbcRepository.java:56–77 claim` 对 23 类再查 owner，同主体幂等，其他情况一律报 `UNIQUE_CLAIM_CONFLICT` 并丢失原因。探针向仓储传入空 owner，实际 NOT NULL 失败被报为唯一冲突；这是接口级反例，未证实某个公开请求可传入该值。`T/ApiRouter.java:691–707,923–940` 将上述 CONFLICT 映射 409，非业务异常 500/INTERNAL_ERROR。建议限定重复键的识别条件；服务端保留脱敏 SQLState、厂商码和阶段，前端继续只接收稳定码、requestId。验收须区分同 owner、异 owner、非重复约束、过期 CAS、1213/1205 和未知提交。
- **E2·池容量。** `S/MarketConfiguration.java:54–78 runtime` 默认最大 20、最小空闲 4、借用超时 5000 ms，Flyway 与在线 UoW 使用同一数据源，启动失败关池。`A/RuntimeWiring.java:77–80,187–211,255–261` 同时存在直接连接的装配分支；Spring 运行时传入池。健康采样缓存 1 秒（28 行）；`P/JdbcUnitOfWork.java:126–131 healthy` 先借连接再 isValid(2)。实际占满两条连接后，健康返回 false；写事务借用失败包装 SQLTransientConnectionException，回收后健康恢复。未实测路由/负载均衡器的摘流延迟。该等待期限不约束拿到连接后的 SQL 或锁等待。生产 Compose 的环境段 `compose.prod.yaml:42 起` 未透传这三个池参数，按该模板只改宿主环境不保证参数生效。`market-app/src/main/resources/application.yml:26–40` 仅对外暴露 health；没有从该配置取得借用等待分位、等待者、活跃/空闲连接的证据。按 Web 实例数 × 单实例上限 + 独立任务/维护/演练连接 + DBA 余量，与实例 max_connections 对账。验收测稳态、滚动发布双份池及热点等待，取请求和借用 P95/P99、超时率与恢复时刻，不建议凭样本增大上限。

## F　迁移与跨版本兼容

1. **接管与结构漂移 F1。** `S/MarketFlywayMigrator.java:56–93,98–120` 默认开启 Flyway；空库正常迁移，有 Flyway 历史转为 Flyway 管理；手工库查表白名单和 `MAX(version)`。`verifyLegacySchemaIntegrity:124–165`、`requireColumnsAndIndexes:168–185` 检列名、主键列序和二级索引名；`listIndexNamesLowerCase:238–253` 仅查 DISTINCT INDEX_NAME。正常 V4 接管计划为 true。仅把 `ix_owner_updated` 改为单列 aggregate_id 时仍为 true；恢复正确索引后仅移除历史版本 2 时，又得到 V4 接管计划。错误索引影响查询路径；缺号不能证明相应变迁曾正确执行。本轮观测到接管决策，未声称运行完整 Flyway 后业务立即失败。既有 `IT/FlywayMySqlIT.java:43–122,125–209` 涵盖空库、重跑、V2/V3、异库、缺列/缺索引与部分 V3。补验完整版本序列、索引列序/方向/唯一性、列类型/默认值/排序规则、引擎及已托管库的物理漂移。按固定提交的已发布 SQL 做比对，新增纠偏迁移或登记人工修复，不改历史 SQL。
2. **有数据的升级。** `db/migration/V1__market_aggregate_store.sql:3 起` 建主快照、认领和手工历史；`V2__catalog_search_projection.sql:3–24` 建投影并登记版本，SQL 内无历史挂牌回填。`P/JdbcCatalogProjection.java:18–32` 中只有保存 Listing 才 upsert 投影；`P/JdbcQueries.java:206–208` 目录从投影筛选。反例条件为 V1 已有挂牌、V2 后未重写该挂牌且无外部回填，此时零行投影可漏展示。实际旧库有无挂牌未经抽样，应在迁移副本按 Listing 对投影的缺行、孤行及可见状态差异验收。`V3__aggregate_payload_schema_version.sql:3–21` 旧行默认 1；`V4__aggregate_updated_at_index.sql:3–17,28,44,60,76,83–85` 默认时间 0，按名字守卫四个索引。0 表示缺历史更新时间，不能作为业务到期时间。对有量库，在副本演练 DDL 耗时、元数据锁等待、磁盘增量及中断后的物理结构；本轮小库未给生产 DDL 窗口。
3. **读旧与禁旧写 F2。** `P/AggregateTypes.java:35` 当前 payload 标识 2；`P/JdbcQueries.java:22–36,80–103` 正常解码读取 payload；`P/JdbcSnapshotMapper.java:15–31` 解密后校验 ID；`J/RecordJsonCodec.java:263–286` 经 upcaster 后按已知 record 字段构造快照；`P/JdbcRepository.java:34–50` 全量重编码并写当前标识。将一条合成 Session 的物理标识置 99、增加未知字段，再执行普通 revoke 保存，实际标识变成 2、未知字段消失。这个合成版本模拟未来写者；已发布 #103 的真实业务反例另见 `docs/engineering/adr/invoice-red-amount-verification.md:7–19` 的红票金额。存量读、旧回执重放、纯迁包双向读写、含新字段的业务升级须分别验收。File `P/FileUnitOfWork.java:44–45,207` 的格式守卫不能代替 MySQL 写者隔离。
4. **切换/失败恢复。** 遵循 `docs/engineering/adr/fulfillment-writer-cutover.md:3,7–17`。冻结 Web 命令、任务、回调与维护写入，列出未知资金/发货事项；清退旧池、撤直接及角色写授权，确认无旧会话和在途事务；停写点备份库与附件、校验后新账号独占写入。保留镜像/提交/数据库恢复点、未决业务计数、核查责任人。新写之后发生故障，先保全故障后库、文件和渠道记录，向前修复并逐项对账；旧程序获准重开写入前，须证明等价业务语义。SDD-013:26 的一般性镜像回退由上述专门 ADR 限定。prior 的 31 项覆盖指定两版和夹具，无法证明线上已撤销所有旧凭据。

## G　备份恢复、诊断与目标

**G1 的失败点。** `tools/restore_verify.py:7–8,775–780` 的账号示例对下划线使用字面转义。`query_mysql_grant_lines:698–713` 读 mysql 的批处理输出，`extract_grant_db_pattern:668–695` 和 `verify_mysql_least_privilege:716–771` 消费文本。`operations_probe.py:90–93,117–126` 的同一授权在原始回显中每处 1 个反斜线，在批处理回显中每处 2 个。实际 CLI 返回前缀 allowlist 拒绝，尚未建库。`IT/PiiEncryptionAndBackupIT.java:669,738–766,864 起` 的成功夹具使用不同的授权拼写。修复应使文档中最小权限配置按字面语义通过，并保留对生产库授权、全局授权、角色/附加授权的负向断言。不能以放宽权限完成验收。本次对照在同一私有实例重新建立专用账号，只授权单一目标库（字面库名模式，仅限这次私有实例），同包成功恢复并确认临时库已清除；没有使用特权跳过开关。

**G2 的证据边界。** `tools/backup_market.py:234–273,367–400,402–428` 在 SQL dump 前后比对 Evidence 引用，按归档内容哈希和大小制作清单，SQL 使用 single-transaction；引用抽样与库外文件跨介质一致依赖停写/同点副本（SDD-013:32）。`tools/restore_verify.py:579–643,931–964,998–1028` 校验包与成员、导入新临时库、生成 `RESTORE_VERIFIED` 后清理；`P/RestoreIntegrityVerifier.java:65–89,93–125,128–148` 核验可解码数、适用密文策略及引用文件。独立样本把一行物理 version 改为 77，payload 中仍为 1，并插入一个合成认领。校验器接受 2/2 个聚合；经真实加密包再次导入后 CLI 同样通过，列出 1 个未引用文件。断言证明一致性检查缺口；认领命名空间有不同语义，不能假设每个 owner 都是同一类外键。建议在隔离库用解密后的聚合逐行核对物理列与 id/version/owner/merchant/state；按已知命名空间核对认领、订单资金、库存守恒、回执/审计、Outbox 及挂牌投影。引入金额错误、回执缺行、认领归属错误、投影漏行的负例，按能力给证书命名。演练工具会删除它创建的库，正式恢复另需可保全候选库、验读、切读/切写和撤回的流程。

**隔离恢复顺序。** 记录事件起点，停新增写和外部副作用，保全现场及日志位置；取最近已验证库包、同点附件、密钥版本与原 AAD，在隔离账号与复制卷验证包哈希、解密、清单、文件、两份 schema history。用独立业务查询核对上述差异以及新写事实。按原渠道单号核查未知支付、退款、发货，记录已决/未决和负责人；按 `docs/engineering/adr/wechat-shipping-acknowledgement.md:5–13` 执行回执未知的人工处置。最后由财务/运维对账户、库存、票据和完整附件签字，恢复只读、再恢复单写和任务，分别记录首个成功业务请求与积压清空时刻。prior 验收 88–98 行还有两包互等的人工核查边界。未决项继续隔离，禁止靠重发推断渠道成功。

**诊断命令。** 以下在已授权的只读会话执行；容量聚合和全表对账优先在隔离恢复库/副本运行。不得采集原始 payload、SQL 文本、会话令牌、授权原文或整份 InnoDB status 入报告。低权限无权访问性能表时，记录“不可观测”，不能填写零等待。

```sql
SELECT @@version, @@transaction_isolation, @@max_connections,
       @@innodb_lock_wait_timeout, @@log_bin, @@binlog_expire_logs_seconds;
SHOW GLOBAL STATUS WHERE Variable_name IN
 ('Threads_connected','Threads_running','Max_used_connections','Connection_errors_max_connections',
  'Innodb_deadlocks','Innodb_row_lock_waits','Innodb_row_lock_time','Innodb_row_lock_current_waits');
SELECT COUNT(*) AS lock_wait_edges FROM performance_schema.data_lock_waits;
SELECT COUNT(*) AS open_trx, MAX(TIMESTAMPDIFF(SECOND,trx_started,NOW())) AS oldest_trx_s
FROM information_schema.innodb_trx;
SELECT OBJECT_NAME, LOCK_STATUS, COUNT(*) AS locks_n FROM performance_schema.metadata_locks
WHERE OBJECT_SCHEMA=DATABASE() GROUP BY OBJECT_NAME,LOCK_STATUS;
SELECT version FROM market_schema_history ORDER BY version;
-- 在已由 Flyway 托管的库执行
SELECT installed_rank,version,type,success,checksum FROM flyway_schema_history ORDER BY installed_rank;
SELECT table_name,index_name,seq_in_index,column_name,collation,non_unique
FROM information_schema.statistics WHERE table_schema=DATABASE()
ORDER BY table_name,index_name,seq_in_index;
SELECT table_name,engine,table_rows,data_length,index_length FROM information_schema.tables
WHERE table_schema=DATABASE() ORDER BY data_length+index_length DESC;
SELECT aggregate_type,aggregate_state,COUNT(*) AS rows_n,SUM(OCTET_LENGTH(payload)) AS payload_bytes
FROM aggregate_snapshot GROUP BY aggregate_type,aggregate_state;
SELECT payload_schema_version,COUNT(*) FROM aggregate_snapshot GROUP BY payload_schema_version;
SELECT COUNT(*) AS listing_without_projection FROM aggregate_snapshot s
LEFT JOIN catalog_projection p ON p.listing_id=s.aggregate_id
WHERE s.aggregate_type='Listing' AND p.listing_id IS NULL;
SELECT COUNT(*) AS projection_without_listing FROM catalog_projection p
LEFT JOIN aggregate_snapshot s ON s.aggregate_type='Listing' AND s.aggregate_id=p.listing_id
WHERE s.aggregate_id IS NULL;
```

按时间间隔取状态计数差，标明数据库启动/采样时刻。wait_edges 是即时等待关系；短时死锁可能只出现在累计计数。InnoDB TABLE_ROWS 用于容量估算。池等待者和借用延时需从应用内部采样，不能从 Threads_connected 反推。锁等待时对照受影响路由、脱敏 requestId、错误码和调度器时间线；记录最老事务和等待数后再决定是否暂停流量。健康端点可从受控内网查看，无需采集业务响应。

```powershell
curl.exe -fsS "$env:MARKET_HEALTH_BASE/actuator/health/readiness"
curl.exe -fsS "$env:MARKET_HEALTH_BASE/actuator/health/liveness"
# 下列为离线演练示意；从部署副本运行，使用已注入的专用凭据和全新输出文件。
python -B tools/backup_market.py --out $env:DR_BUNDLE --data-dir $env:DR_FROZEN_DATA
python -B tools/restore_verify.py --backup $env:DR_BUNDLE
```

备份进程配置专用源连接，恢复进程配置专用 RESTORE_VERIFY 连接，使用匹配的备份密钥/AAD 与 PII 密钥环。选择保留原文件名或双方显式给相同 AAD；先消除 G1。SQL 样例为运维手册，本轮没有对生产运行。需要定位物理版与内容版偏差时使用域解码器，只输出偏差计数；直接从所有 JSON 提取 version 会把密文信封误判为缺字段。

**RPO/RTO 候选，待经营与运维共同确认。** 产品基线 `docs/baseline/01-易富路双板块产品PRD-v1.0.md:356` 仅建议每日备份并要求评审。RPO 按故障时刻与最近可恢复的库、附件共同时间点之间的时间差衡量，同时另报受影响的已确认业务笔数；RTO 从服务中断到恢复经核验的业务能力，另报积压排空时间。以下为评审输入。

| 场景 | 候选 RPO / RTO | 达标前提、测量与不达标动作 |
|---|---|---|
| 计划版本切换 | 停写边界内 0 丢失；恢复对外单写 ≤ 60 min | 排空旧连接、库与附件同点、保全外部在途清单；以最后成功命令、新版第一笔核准交易及两边对账计数验证。超过窗口继续单写隔离，走向前修复。 |
| 普通试点数据，仅每日整包 | ≤ 24 h / ≤ 4 h | 每天均产生可解密、可还原的离机包；以最新成功恢复点年龄告警，漏一次即可能超 24 h。测实际取包、调钥、解密、导入、业务核验、恢复服务全过程。 |
| 订单、库存、资金及关键附件 | ≤ 5 min / ≤ 2 h；已确认外部资金逐笔对齐 | 需要连续可重放日志、基准备份坐标、同点不可变附件/版本、异地副本和渠道流水保全。现有备份参数 `tools/backup_market.py:373–385` 未记录可重放坐标，仓内材料未给出这条 PITR 链；事故事实无法对齐时继续冻结相关写操作。 |

本轮正向对照从调用恢复 CLI 到返回用时 **1.266 秒**，计时范围不含取包、审批、复制、真实 PII/渠道对账和切流。业务量、更新速率、附件体积、异地带宽、还原并发以及生产 KMS/密钥取回均未知。试点前用脱敏实量级副本测冷恢复、最近时间点、缺日志段、错密钥/AAD、附件缺失和旧会话未退场；按业务损失和实际各阶段耗时确认目标。

## H　数据与进程生命周期

| 对象 | 现有行为 / 反例 | 可验收的治理缺口 |
|---|---|---|
| Session、账号及成员 | `C/IdentityCases.java:145–167,203–229,389–431` 会话 8 小时、登出撤销、注销时匿名化与回收登录认领；过期或撤销仍有快照。 | 分类型测日增、过期数量、注销后恢复副本的可见性；若建立清理，须保留仍有义务的主体与访问控制事实，防止恢复旧包使已注销身份重新可用。 |
| 订单、资金、票据、回执及审计 | `C/CaseSupport.java:163–210` 回执含指纹和原结果，重放重验；发票 ADR:7–11 还用历史回执恢复已交付事实。账务唯一声明、回执、审计互有依赖。 | 由业务、财务及数据责任人确定热/冷边界、争议保全和恢复后的重放期限；归档前后同键回放结果、冲突指纹拒绝、票据交付和金额一致。禁止按统一年龄删除所有回执或认领。 |
| Outbox、Inbox、补偿游标 | `C/ReliabilityJobs.java:30–80` 锁内按接收人去重，存 Inbox、安排适用的发货任务并写 SENT；失败另事务标记。`C/JobScan.java:20–64` 持久化扫描提示，消费时复判状态；`Records.java`（`market-domain/src/main/java/com/yifulu/market/domain/operations/model/aggregate/`）18–35 行保存状态及尝试次数。 | 记录分状态数、最老待办年龄、积压增速、失败分类/重试后副作用。SENT、已读或 DEAD 不能作为全局销毁条件；先验证审计链、去重记录、外部确认及恢复演练。 |
| Evidence 与密钥 | `C/EvidenceCases.java:54–83,99–122` 和 `P/RestoreIntegrityVerifier.java:126–148` 处理未决、未引用 .bin、临时 .part。SDD-013:32–42 支持停写副本分类；备份带未引用 .bin，核查 .part 须另存目录副本。 `P/JdbcKeyRotation.java:81–88,117–156` 分页重加密及版本 CAS。 | 本轮验证归档中未引用文件留存；未执行在线清理。先核引用、旧归档、上传记录与保全状态再处置。活跃库完成换钥之后，历史归档仍可能需旧密钥；按密钥版本索引每个保留包的恢复结果，再审批退役。 |
| 进程/池/后台作业 | `market-app/src/main/resources/application.yml:3–11,32–40` 优雅关闭与默认分阶段 30 s；`S/MarketConfiguration.java:150–195` 默认 30 s 调度，按进度及 finally 更新心跳。`A/RuntimeWiring.java:255–261` 关闭 UoW。`compose.prod.yaml:38–41` 限容的是容器日志。 | 作业每轮抛错也可刷新心跳，readiness/liveness 绿不能证明积压下降。除探针外测滚动重启时在途事务、调度双实例、旧连接数清零、首次重放与最终业务效果。 |

仓内 `market-domain/src/main/java/com/yifulu/market/domain/shared/Repository.java:22–29` 定义 save/claim/releaseClaim；`P/JdbcRepository.java:81–90` 可以按 owner 释放认领。所审 Java 持久化路径未见针对 aggregate_snapshot 的通用物理清理，未取得生产侧归档、销毁或异地保留的证据。建议按类型记录热库天数、归档检索 SLA、清理责任人、保全例外、删除审计和备份自然到期；期限由责任人批准。容量估算同时计入索引、密文膨胀、附件与演练临时双份空间。

## 建议批次与退出断言

1. **先解除恢复阻断（DBA、备份工具维护者）。** 修复 G1，使用文档授权真实演练；无额外授权、无跳过开关、目标临时库已清除。补 G2 的物理版本与业务对账，分别注入偏差应拒绝开放写入；完整无损副本应通过。保留不含凭据的对账计数、授权类别、执行窗口及结果。
2. **旧库接管与发布门禁（迁移和业务维护者）。** 新增 F1 的两种独立负例、非空 V1 挂牌回填断言；比较标准 schema、校验未支持的快照版本、复验失效旧凭据。用含新版字段的业务对象证明旧写被挡、新写后数据完整。
3. **事务与容量（应用与平台）。** 细分 E1/E2 服务端原因；测默认与部署实参、锁等待、1213 尝试上限、执行/提交未知、池耗尽及恢复。采集不含 SQL 参数的等待与排队指标；用同一幂等键断言最终一次业务效果。优雅停机后须无旧写连接、在途命令和重复外呼。
4. **恢复目标与生命周期（运维、财务、数据责任人）。** 用接近生产规模的库和附件双演练并签 RPO/RTO。打通跨介质 PITR、资金未知单人工交接、历史密钥取回、离线保全与隔离候选库放行；验证冷归档可读、回执仍可授权重放、附件可核验、数据保留/销毁有据。没有实量测时前，保持候选状态。
