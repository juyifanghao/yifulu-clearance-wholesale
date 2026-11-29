# #78 模型迁包兼容验证

## 正式验收入口

在候选提交的工作树中，用实际迁包前的主线 SHA 和候选 SHA 执行。需要 Python、Git、JDK 17、MySQL 8 服务端及客户端、Connector/J。两棵树应包含同一批业务修复。

```sh
python verification/probes/model_migration.py PRE_MOVE_SHA CANDIDATE_SHA --audit-moves
python verification/probes/disposable_model_mysql.py PRE_MOVE_SHA CANDIDATE_SHA --mysql-home /path/to/mysql --mysql-driver /path/to/mysql-connector-j.jar
```

文件库和 MySQL 都通过业务用例写入订单、预约和付款回执。读端用原主体和原幂等键重放，比较完整响应、聚合状态，并核对预约接受后取消、异主体拒绝和同键改参冲突。两个方向分别从空库开始。路径审计对照两棵 Git 树，核对迁包路径、测试资源、SQL 迁移和已发布契约。

MySQL 入口创建临时本地实例，分别执行两版自己的迁移，使用合成凭证和仅能访问一个演练库的恢复账号。写端使用本版文件存储和生产备份工具生成加密包，读端用本版生产恢复工具验证每条快照及证据文件。恢复工具自动清理演练库后，探针在新建库中导入同一份已校验备份，重放旧回执、逐批轮换密钥，比较行版本和唯一认领，确认再次轮换更新零行。只持旧密钥的校验进程必须得到 `PII_DECRYPTION_FAILED`，只持新密钥的新 JVM 必须通过完整性校验和业务重放。

将实际输出保存在 `verification/results/model-<候选完整 SHA>/`。两个方向各有一行 `PASS`，其中 `writer` 和 `reader` 互换，`probe` 等于本次候选 SHA。恢复日志另记录每个加密包的 SHA-256、恢复行数、证据文件数及实际轮换行数。

## 已合入主线的业务职责

- **预约（#94）**　`Records.Appointment.respond` 校验状态为 `REQUESTED` 和回复文本，递增版本，按决定转为 `ACCEPTED` 或 `DECLINED`。`Appointment.cancel` 管理取消转换。`AppointmentCases.appointmentReply` 负责检查商家权限、调用聚合、保存变更和记录回执。
- **付款（#95，`0032a8b`）**　`TradeOrder.acceptsPaymentAt` 接受 `PENDING_PAYMENT` 或 `CLOSING` 订单上不晚于 `expiresAt` 的付款。`StockReservation.isReserved` 判断预留状态。`PaymentCases` 核对金额、收款方和交易号，确认支付事实，并在同一事务中根据预留和订单条件确认库存及订单，或将订单记为 `PAYMENT_EXCEPTION`。
- **迟到款冲正**　`AfterSalesCases.resolveLatePayment` 针对已确认收款的异常订单预占退款预算，按订单总额创建退款单。`confirmRefund` 经复核后确认退款并更新订单、预算及支付记录。探针分别在截止时刻与晚一纳秒确认付款，并对迟到款实际执行冲正，核对累计退款分值等于订单总额。读端重放的是原付款确认回执。
- **目录（#96，`4c19e53`）**　`CatalogReadRepository` 定义目录查询及 `searchCatalogIds`。`CatalogUnitOfWork.readCatalog` 让搜索、商品及商家读取共享一个事务快照。列表与详情由 `CatalogQueryService` 调用。两个接口随 #78 迁入 `catalog.adapter.repository`。

## 历史排练及其版本

| 版本 | 已执行的验证 |
| --- | --- |
| 首次集成，`888443e` → `a045779` → `d9bf8d5` | 从 `d433300` 整合 #82 `d1e1735`、#88 `9aa4752`、#85 `986363e`、#80 本地 `a860f1b` 与 #78 `a17855b`。此前新增的 Java 消费者经适配后，核心 173 项、微信模拟 42 项、交易授权 10 项、Maven 65 项（含 11 条架构断言）、单版 MySQL 22 项通过。该版导出 73 个命令、107 条路径、151 个 schema，客户端 44 项、交付检查 102 项通过。初版路径清单共 55 项。 |
| `888443e` ↔ `d9bf8d5` | 两个 JVM 双向通过文件库重放旧订单。该场景的载荷版本为 2，注册类型为 37。 |
| `e25b22d` ↔ `d9bf8d5` | MySQL 8.0.31 双向重放历史订单和加密行，逐行比较载荷摘要。该次运行限于同库读写。 |
| 第三轮临时镜像 `62efc8a` ↔ `5beea44` | 在 #95 和 #96 的业务实现上整合当时 #80、#89 的头。审计 57 项迁包路径。两个方向各恢复 171 条快照和 6 个私有证据文件，轮换 64 条密文，旧密钥单独读取被拒，只持新密钥的业务重放通过。该镜像 Maven 118 项、独立 MySQL 22 项通过。 |
