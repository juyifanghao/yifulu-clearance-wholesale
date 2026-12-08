> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# 第二轮新增发现与复验证据

审查起点为 `e25b22db841f3b9d7fcb2e2736f1b14893163ca0`。在该 Git 树中按七个模块的 `src/main/java` 计有 155 个正式 Java 文件。第一轮 PR-00 的 139 个文件对应其自身的锁定提交。以下文件与行号固定到本轮起点。

## E01　高　提交已生效，JDBC 确认丢失，随后数据库又不可读。

[market-case/src/main/java/com/yifulu/market/cases/EvidenceCases.java L66](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/EvidenceCases.java#L66) · `blobs.deleteIfExists(createdStorage[0]);`

可能删除已被 Evidence 和回执引用的唯一文件。

锁定相同账号后核查本次文件 ID；未知时保留。旧版数据库有一行 Evidence 而磁盘为空；同测试文件在发布修复上通过。

## E02　高　发布后事务遇到死锁，JdbcUnitOfWork 重做业务回调。

[market-case/src/main/java/com/yifulu/market/cases/EvidenceCases.java L49](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/EvidenceCases.java#L49) · `String storage = blobs.store(id, bytes);`

同次上传产生第二个文件 ID，数据库只引用其中之一。

先在可重试事务之外一次发布，再在事务中复用相同 ID。在真实 MySQL 连接上注入 1213 与回滚，旧版留下两个文件。

## E03　高　两次并发上传都通过旧回执检查，或发票授权在文件发布期间撤销。

[market-case/src/main/java/com/yifulu/market/cases/EvidenceCases.java L47](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/EvidenceCases.java#L47) · `caseSupport.lockActiveUser(tx, actor);`

同键产生残留文件，或在丧失权限后提交发票。

发布前和最终事务中均鉴权、检查回执，最终按角色 ID 排序锁定授权定义。两连接验证同键同内容、异内容及自定义角色禁用；明确验证文件、审计、回执、原字节。

## E04　高　写入过程中磁盘拒绝继续写入。

[market-infrastructure/src/main/java/com/yifulu/market/infrastructure/storage/LocalBlobStore.java L146](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-infrastructure/src/main/java/com/yifulu/market/infrastructure/storage/LocalBlobStore.java#L146) · `Files.write(target, bytes, StandardOpenOption.CREATE_NEW);`

不完整的 .bin 可能进入读取或归档路径。

排他创建同目录临时件，数据刷盘并关闭后排他发布最终名。ext4 文件大小限制 4096 字节，旧版可读到 32768 字节输入的前 4096 字节。

## E05　中　目录不可写或临时件 unlink 失败。

[market-infrastructure/src/main/java/com/yifulu/market/infrastructure/storage/LocalBlobStore.java L169](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-infrastructure/src/main/java/com/yifulu/market/infrastructure/storage/LocalBlobStore.java#L169) · `} catch (Exception ignored) {`

上层收到了清理成功的假象；发布后的二次删除还可能掩盖原失败。

公开删除传播失败；正式名发布后交还业务 key 并记录临时名清理异常。ext4 目录 0500 时旧实现继续返回；修复版保留错误与文件。

## E06　高　上传进程在正式文件发布后、数据库写入前终止。

[market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/RestoreIntegrityVerifier.java L101](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/RestoreIntegrityVerifier.java#L101) · `verifiedBlobs++;`

从数据库单向校验无法列出没有业务行的文件。

离线匹配副本逐行验字节，再从目录反查 .bin 和 .part，保留原件。独立 JVM 在真实 store 成功后 halt(42)；旧报告没有条目，新报告列出 key，归档恢复后仍可核对。

## E07　高　缺少证据卷，数据库恰好没有 Evidence 记录。

[tools/backup_market.py L218](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/tools/backup_market.py#L218) · `if evidence_dir.exists():`

错误地生成有效空包，恢复端重建空目录后无法辨认原卷丢失。

归档前校验源目录存在且为真实目录；零引用时也执行。在相同隔离库上对照存在的空目录与缺失的目录。

## E08　高　原事务已鉴权且出现业务异常，回查回执时权限已变。

[market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java L142](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L142) · `var committed = uow.readOnly(tx -> tx.find(CommandReceipt.class, receiptId));`

回退返回旧的业务结果；供应商回调有独立的同类路径。

在读取回执的同一快照验证当前身份、资源权限或当前凭据。普通重放与异常回退需要分开验证。

## E09　中　Node 与 Maven fork 共享原生标准流。

[market-app/src/test/java/com/yifulu/market/SpringMySqlBrowserE2EIT.java L40](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-app/src/test/java/com/yifulu/market/SpringMySqlBrowserE2EIT.java#L40) · `pb.inheritIO();`

B001–B009 和所有 IT 可通过，但 Failsafe 的进程通信报错并拒绝构建。

隔离子进程的标准流，保留原超时、退出码、日志尾和断言。PR #74 的 8769cfe 有 16 项 IT、0 个断言失败，构建因 std/in stream corrupted 失败。

## E10　高　合法文件缺失，目录另有未引用的 .bin，二者数量抵消。

[tools/backup_market.py L356](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/tools/backup_market.py#L356) · `if db_evidence_count > 0 and len(evidence_inventory) < db_evidence_count:`

数目校验无法证明归档能恢复全部数据库引用。

按引用键、大小及摘要验证对应归档成员。用错文件、同名错内容、合法额外文件三种离线副本验证。
