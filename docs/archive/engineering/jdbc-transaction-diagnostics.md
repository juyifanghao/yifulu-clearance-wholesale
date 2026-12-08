> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../README.md)。

# MySQL 写事务故障诊断（PR-DB-04）

基线为 `fe5058d`。DB-00 的 `operations.md` E1/E2 和 `operations-result.json` 在独立 MySQL 8.0.31 实例分别见证了空 owner 误报、真实死锁、锁等待超时、池借满和归还后恢复。H1 记录的保留期限仍需业务裁决。回执、认领、快照及证据可能仍用于重放或事后核对，此次不引入清理任务。

|发生位置|可判定的结果|排查与处置|
|---|---|---|
|JdbcUnitOfWork.openWriteConnection|借用失败，业务回调执行零次。写入口保留驱动异常类型，Hikari 池耗尽时可见 SQLTransientConnectionException。|按 requestId、发生阶段和池状态排查。核对活跃、空闲、等待者、借用超时及恢复时刻；连接上限要计入实例数、滚动发布和后台任务。连接借用期限不限制已借连接上的 SQL 耗时。此切片没有生产容量数据。|
|JdbcRepository.claim|已有同主可重放，已有异主返回 UNIQUE_CLAIM_CONFLICT。并发插入仅在 MySQL 1062/23000 后复查认领；空 owner 的 1048/23000 返回 DATABASE_CONSTRAINT_CONFLICT。|按服务端 SQLState 和厂商码区分违反的约束。新保留的约束异常原因只含固定消息与分类，避免携带唯一键原值。CAS 更新零行仍返回 VERSION_CONFLICT。|
|JdbcUnitOfWork.transact 回调失败|先回滚；真正的 MySQL 1213 可重跑整段回调，含首轮共至多三次。退避前已归还连接。1205 只向上传递 DATABASE_RETRYABLE_CONFLICT，先前语句随整段回滚。|检查 cause 中的 1213/1205 及 suppressed 清理错误。回滚或归还失败时停止自动重试。业务回调可能被执行多次，外部付款、发货等结果须独立核查。|
|调用 commit 时收到结果|明确的死锁受害者 1213 仍可按上述规则重试；明确的事务回滚状态 40000/40001 保留数据库错误。缺少明确结论的提交异常标记为 `Database commit outcome unknown`，保留 cause。|尝试 rollback 以清理仍打开的事务，但它无法撤销已经持久化的提交。保存原幂等键、指纹、身份和 requestId；恢复连接后按当前授权核查回执及权威业务记录。涉及外部渠道时核对原渠道单号。|
|commit 正常返回、随后 close 抛 SQLException|提交已经确认。服务端阶段为 `Database committed; connection close failed`，即使 close 报 1213 也不会再次调用业务回调。|检查池及驱动的连接归还；按原键核对已提交效果。不要以新键重复发起原操作。|

HTTP 错误由 ApiRouter.handle/status 映射。业务冲突对外仍用稳定业务码，提交结果未知、归还失败和借用失败沿通用服务端错误路径返回 INTERNAL_ERROR 与 requestId。不要把 500 解释成已撤销，也不要把可重试冲突解释成外部渠道已成功。诊断材料只记录阶段、错误分类、尝试次数和脱敏标识。

## 对照断言

- MySqlVerification 的 `non_duplicate_claim_constraint_rolls_back_without_owner_conflict` 在认领前插入一条标记，再触发真实 NOT NULL。断言 1048/23000、通用约束码及两条认领都不存在。原有 M004/M005 和 M015 分别覆盖过期 CAS、异主认领及多连接竞争。
- JdbcTransactionFailureTest 通过受控 JDBC 返回值直接触发同主/异主重复键、三轮死锁、回滚失败、借用失败、提交异常与提交后归还异常。断言错误分类、回调次数以及回滚/归还/重借顺序。
- JdbcContentionIT 用双连接和屏障制造反序锁，断言两个事务最终各认领一次且回调合计三次。另由一条连接实际持锁，断言 1205 只尝试一次且前序标记消失；两条连接都被借用时探活失败，归还后恢复。
- EvidencePublicationIT 在真实提交完成后注入未收到回执的异常，并令后续借连接失败。断言提交阶段、SQLState、单次发布；独立连接仍能读到证据、原始回执和审计，恢复后同键重放不增加行数。原有真实 1205 和提交点合成 1213 断言继续执行。该故障注入并非生产网络中断的测量。
