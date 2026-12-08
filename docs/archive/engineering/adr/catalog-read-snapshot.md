> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# ADR：公开目录的搜索与商品组装共用读快照

**决定（已采纳，#96 于 `4c19e53` 合入主线）**　保留 `07718ec` 的目录专用读契约。2026-11-29 复核时，该提交直接基于主线 `4b6b0b2`。JDBC 和 Memory/File 在主线上都支持搜索。需要纠正的是通用接口允许调用方依赖一项可在运行时抛错的能力。第三轮只补本决策。

## 选择依据

主线只有目录列表和详情调用 `searchCatalogIds`。通用读仓储却提供默认实现，抛出 `CATALOG_SEARCH_UNSUPPORTED`。把它改成通用抽象方法，会让对账等无关仓储也承担目录搜索。单独注入能自行开连接的搜索 DAO，则可能先读出挂牌 ID，再从另一个快照读到已冻结的商家。[通用读契约](../../../../market-domain/src/main/java/com/yifulu/market/domain/shared/ReadRepository.java#L6) · [专用搜索方法](../../../../market-domain/src/main/java/com/yifulu/market/domain/catalog/adapter/repository/CatalogReadRepository.java#L19)

目录回调同时提供搜索和聚合读取。列表在回调内筛选 ID 并组装商品。详情在回调内检查上架、场景、商家及卖家类型，再按商家和 SPU 搜同款并批量读 SKU 和库存。普通 `readOnly` 的回调仍只见 `ReadRepository`。[列表](../../../../market-case/src/main/java/com/yifulu/market/cases/CatalogQueryService.java#L95) · [详情](../../../../market-case/src/main/java/com/yifulu/market/cases/CatalogQueryService.java#L140) · [回调签名](../../../../market-domain/src/main/java/com/yifulu/market/domain/catalog/adapter/repository/CatalogUnitOfWork.java#L7)

## 五处边界及再拆条件

| 位置 | 实际调用链与本次处置 |
|---|---|
| `ApiRouter` | 两个公开 GET 分支绑定参数、委派 QueryFacade、包装响应。商品可见性及 SKU 组装已在用例内。若新增渠道也展示目录，复用这两个用例。[HTTP 入口](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L444) · [委派](../../../../market-case/src/main/java/com/yifulu/market/cases/QueryFacade.java#L43) |
| `CaseSupport` | 目录使用时钟、配置和校验。运行时把同一存储交给 support 和目录服务，保留 support 的通用 UnitOfWork 字段。命令写入在事务中鉴权、执行业务并记录回执和审计；异常恢复在读回事务中重验当前账号和回执权限。若单独提取命令执行器，需覆盖原回执和异常回查两条路径。[装配](../../../../market-app/src/main/java/com/yifulu/market/app/RuntimeWiring.java#L109) · [写入与回查](../../../../market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L121) · [目录校验](../../../../market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L219) |
| `AfterSalesCases` | 银行退款确认和微信退款事实共用 `applyRefundFact(tx, …)`。退款履约数量分配已交给 RefundFulfillmentAllocation。写入编排沿用传入的 tx 锁订单、支付、退款，并更新额度、派单、发票及 Outbox。该路径没有目录搜索。将来变更退款分配，应独立验证冻结金额、库存额度和重复事实。[命令](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/AfterSalesCommandRegistry.java#L20) · [渠道事实](../../../../market-case/src/main/java/com/yifulu/market/cases/WechatPaymentCases.java#L385) · [原事务记账](../../../../market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L336) |
| `JdbcUnitOfWork` | 搜索和组装沿用原只读连接及 REPEATABLE READ，结束时 rollback。写入仍在保存聚合的同一连接上同步投影。若引入读副本或独立搜索引擎，应另行决定跨存储可见性。[读事务](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/JdbcUnitOfWork.java#L99) · [投影写入](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/JdbcRepository.java#L50) |
| 目录仓储 | JdbcQueries 执行查询，Memory 在锁内提供同一 Tx，File 继承此实现。目录回调仍能读取其他聚合；CatalogUnitOfWork 本身也继承写事务入口，受限的是回调参数。装配点目前只传入同一个存储。如出现独立只读实现或需要支持多个数据源，再评估更窄的端口。[目录 SQL](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/JdbcQueries.java#L206) · [内存快照](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/MemoryUnitOfWork.java#L39) · [文件存储](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/FileUnitOfWork.java#L12) |

## 验证与复查

- **本轮编译检查。** 用 Java 17 编译仅含方法调用的探针。以通用 ReadRepository 接收者调用 `searchCatalogIds(null)`，主线能通过编译，候选提交报找不到方法。以候选 CatalogReadRepository 接收者调用搜索可编译，调用 `save` 编译失败。
- **本轮定向实跑。** 下列 Maven 命令通过 19 项 JUnit，失败、错误、跳过均为零，覆盖退款分配、回执恢复鉴权和含目录分页的离线套件。[退款分配](../../../../market-app/src/test/java/com/yifulu/market/RefundFulfillmentAllocationTest.java#L12) · [回查鉴权](../../../../market-app/src/test/java/com/yifulu/market/verification/ReceiptRecoveryAuthorizationTest.java#L94) · [跨百条目录分页](../../../../verification/java/com/yifulu/market/verification/CoreVerification.java#L1522)
- **既有 MySQL 实跑。** 复核 `07718ec` 完整 profile 报告，Surefire 53、Failsafe 16，零失败、零跳过，内含 MySqlVerification 22 项。M011 对列表和批发详情分别断言只取一条连接。另一连接提交商家冻结后，原快照仍能读到 ACTIVE 商家和两个同款，新请求返回空。M011/M014 覆盖目录商品 ID、聚合升序 ID、最新排序旧 ID 和复合游标。File 关闭重开的本地记录另行核对，尚无该临时探针的常驻 Maven 门禁。[单连接与冻结交错](../../../../verification/java/com/yifulu/market/verification/MySqlVerification.java#L308) · [游标续页](../../../../verification/java/com/yifulu/market/verification/MySqlVerification.java#L902)
- **计划与环境。** 对比父提交，JDBC 搜索 SQL、绑定及通用分页方法体相同。此前在 MySQL 8.0.31 的 118 条合成投影上执行 EXPLAIN，清仓分类续页为 `range / PRIMARY`，商家同 SPU 为 `ref / ix_catalog_spu`。生产基数和时延仍需现场测量。

```sh
git grep -n -F 'searchCatalogIds(' 4b6b0b2 -- 'market-*/src/main/**'
git grep -n -F 'searchCatalogIds(' 07718ec -- 'market-*/src/main/**'
git diff 4b6b0b2 07718ec -- '*JdbcQueries.java' '*JdbcUnitOfWork.java'
mvn -B -ntp -o -pl market-app -am -Dtest=ReceiptRecoveryAuthorizationTest,RefundFulfillmentAllocationTest,OfflineVerificationTest -Dsurefire.failIfNoSpecifiedTests=false test
```

复跑真实数据库用例可沿用 quality-gate 的隔离 MySQL 初始化步骤和 `mvn -B -ntp -Pmysql-it verify`。HTTP、持久化格式和迁移保持兼容。仓外如直接构造 QueryFacade/CatalogQueryService 或引用旧 Repository.CatalogQuery，需同步迁移 Java 调用。回滚此切片可撤回目录契约提交，无数据回填。
