> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../../README.md)。

# 更新时间游标的事务边界

2026-11-30 在隔离 MySQL 8.4.13 上，用两个 JDBC 事务和两个 JVM 验证 `JdbcRepository.nextUpdatedAtMillis` 及 `JdbcQueries.queryNewestPage`。各项断言和精确提交见 result.json。所有时钟输入干预仅在探针进程中生效。

- 锁存器让先写入的事务后提交。第二个事务已提交时，普通查询只看到它；两个提交均完成后，列表依写入时取得的毫秒值降序排列。提交顺序与该排序不同。
- 取得第一页的复合游标后，另一条原本未读的行被更新，移动到游标之前。下一次请求无法在原游标之后读到它。单事务 RR 可固定一次读取的视图，多次 HTTP 请求各自开始新事务。
- 用前次时钟读数领先一天模拟本进程观察到时钟回拨。实际持久化的下一个值比进程内高水位大 1。启动冷 JVM 后，它随后提交的新记录使用本机当前时间，在降序列表中排列在高水位记录之后。断言直接比较持久化的时间列，未调整主机系统时间。

该排序用于后台最近更新列表。需要重放、资金窗口或跨实例提交顺序的调用，应使用相应业务事实或专门的持久化序列。生产多实例时钟偏差和跨请求浏览的一致性需求尚待部署及产品确认。

**复跑** 从仓库根执行 `python tools/verify.py`，以 `.build` 为 classpath 将本目录的 OrderingProbe.java 编译到临时目录。将该目录、`.build`、Connector/J 加入 `--probe-classpath`，运行上级目录的 `measure.py --sizes 10000 --samples 1 --probe-main com.yifulu.market.verification.OrderingProbe --mysql-bin <隔离二进制目录> --probe-classpath <classpath> --output <新文件>`。运行器创建并关闭独立 MySQL 实例。

上级目录的 source-inventory.zip 另含固定基线 976 个仓储调用点、JDBC 语句、测试断言台账及审计脚本。解压至独立临时目录，从干净的 fe5058d 检出目录调用脚本，运行环境和依赖见 operations.md；摘要按 Git 文件内容计算。

原基线 SQL 夹具给待投递 Outbox 使用了 PENDING；其原始计划和计时据此解读。验收复测使用实际的 NEW 状态，并显式填充目录投影列。Java 探针先用当前 JDBC 打开空演练库，再生成查询夹具。夹具仅用于读取负载，完整历史迁移和单写效果由独立业务演练验证。

operations.md 中 operations-result.json 的摘要绑定原始 Windows 证据字节（CRLF）；本目录 SHA256SUMS 绑定仓库内文件（LF）。
