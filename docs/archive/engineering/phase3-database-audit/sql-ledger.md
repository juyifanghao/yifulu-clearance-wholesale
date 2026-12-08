> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# PR-DB-00 独立 SQL 复审

固定源码 `C:\Users\Profe\.codex\worktrees\phase3-db-audit\yifulu-clearance-wholesale`，提交 `fe5058d4ff692cd088a3454bac2ae4ee85d04d74`。以下行号都属于这个提交。短文件名可在同目录 TSV 的 `file` 列解析为仓库相对路径。

## 可复核的结论

|结论|最小反例或见证|可核查的断言与局限|
|---|---|---|
|有存量 Listing 的 V1 库升至 V2，已有商品可能从公共列表消失。|V1 已有一条已发布、未过期且商户有效的 Listing。V2 第 3–24 行只建空投影和登记版本。后续只改库存，CatalogProjectionDao.updateAvailableQuantity:42–48 按 ID 更新零行也会返回。JdbcQueries.searchCatalogIds:206–250 从投影起查，读不到这个 Listing。|迁移后的业务断言应是该 ID 出现在目录中。FlywayMySqlIT:89–109 验证空库版本及从已建 V2 升级；MySqlVerification:296–326 在当前版本建商品。两者均未构造这个存量 V1 反例。属于迁移路径的静态缺口，实际是否存在此类来源库需另有运营证据。|
|V4 同名二级索引可能通过存量接管检查，即使列序不同。|表列及主键正确，将 ix_owner_updated 定义成只含 aggregate_type 的同名索引。MarketFlywayMigrator:157–164,175–184,238–253 只对二级索引名做包含判断；V4:35–49 的创建条件也只查名称。|断言应逐位比对索引列、方向。FlywayMySqlIT:160–168 覆盖缺失索引，196–206 覆盖虚报 V4。源码不能证明部署库已有错索引。|
|一个公共目录请求可以在同一连接里发出数百次 SQL。|一页恰有 100 个可见、有效的普通商品，无旧库存、无混批。一次 Q7 后，每项各取 Listing、InventoryItem、Merchant、Storefront 和场景目标，即至少 501 条读取语句，还没计类目祖先。相同商户与店铺也在循环中逐次读取。|CatalogQueryService.catalog:106–148、publicView:249–323；MySqlVerification:323–330 分别断言列表/详情各借一次连接，没有计数语句。501 是该输入下的源码推导，不是耗时、扫描行数或实测值。|
|商户列表的一页可以解码其他商户的全部有效自提点。|仅返回一个商户，全部 10,000 个 ACTIVE 自提点都属于别的商户。enrichMerchants:397–407 每批 100 条，先解码再按 merchantIds 过滤；此分支读 101 页，其中 1 页为空，计数为零。|ResourceQueryService.list:230–237 限定为非空且要求 enrich 的响应。反例排除了鉴权、主列表和 Storefront 批取，未假设优化器读了多少物理页。|

## 机器材料与覆盖口径

|文件|用法|
|---|---|
|sql-statements.json|83 条记录。每条有稳定 ID、方法、行段、语句模板或工具委托、可定位的执行行。包括生产 JDBC、恢复校验、V1–V4 每一顶层语句、备份/恢复 CLI 及独立验证工具。方括号表示条件拼接，IN 的乘数表示占位符数量。|
|sql-calls.tsv|按 `file,line,end,caller,target,kind` 查调用。repository 是仓储/UoW 符号，jdbc 是 JDBC 调用，query-arguments 还原 Query/CatalogQuery 参数位置，edge 是项目内调用，dispatch 是候选覆写关系，command 是命令绑定。test-sql 给出测试直接传给 JDBC 的脱敏形状，sql-literal 是字符串定位线索，两者不能相加为执行数。|
|sql-entrypoints.tsv|80 个去重命令注册、35 个 HTTP 分支及 7 个运行入口。由注册表达式或路由源行段关联第一层可解析调用，再通过 sql-calls.tsv 的方法签名查后续边。路径前缀的尾部资源 ID 由路由解析。HTTP 通用鉴权、回调、备份和迁移委托见下文。|
|sql-assertions.tsv|4,525 个 Java 测试/验证断言及断言辅助调用，含方法、位置及脱敏参数。保留测试语料索引供复核，也包含与数据库无直接关系的断言。文末给出能支持各 SQL 结论的具体断言。|

用 `sql_inventory.py` 调用 `SqlAudit.java` 对 290 个已跟踪 Java 源文件做 JDK 17 语法和类型分析，涵盖七模块、测试及 verification；排除 tools/naming 的源码命名检查器。无注解处理、生成字节码或运行应用。用 `sql_shapes.py` 重建 SQL 清单，`sql_check.py` 独立用源码检索与类型解析交叉核对：src/main 中 27 个显式 JDBC executeQuery/executeUpdate/executeBatch 调用位置全部落入台账；同一执行点可选择两种 SQL（点读是否加锁、快照插入或更新）。另核对了路径、行范围、80 个注册名与 81 组双列游标布尔式。27 不包含由客户端、驱动、Flyway 生成的语句、测试夹具或运行频次。

## 语句、条件与索引

下表的 Q/W/P/K/M/B/V/H 编号可直接在 JSON 中取完整模板。Q 表示聚合/目录查询，W 和 P 分别是主存储写与目录投影维护；K 为密钥轮换，M 为迁移元数据，B/V 为备份及恢复，H 为探活。

|ID 与代码|实际数据库操作、绑定与返回|索引或放大条件|
|---|---|---|
|Q1/Q2 · JdbcQueries.selectById:22–36，JdbcRepository.findForUpdate:23–26|按 type,id 取 payload，可加 FOR UPDATE。ReadRepository.get:9–10 将缺失转成 NOT_FOUND；Repository.getForUpdate:18–20 对锁读同理。|聚合复合主键单点。普通 find 即使位于写事务内也不加锁。命中后走 JdbcSnapshotMapper.decode/decodeAndCheckId，解码且核对行标识。|
|Q3 · JdbcQueries.findAll:39–77|过滤空/空白、按首次出现去重，每 200 个 ID 一次 type + IN，命中才解码，按输入顺序返回只读 map。|去重后 U 个有效 ID，对应 ceil(U/200) 条 SQL，空集零条。201 个不同 ID 是两条；缺失项从结果剔除。域接口默认逐个 find 的实现不代表 JDBC。|
|Q4 · JdbcQueries.query:80–111|type 必填，可独立拼 owner、merchant、state 等值及 id 大于游标，按 id 升序 LIMIT。读取 id,payload。|type 单独可走主键；单个作用域可匹配相应 ix_owner/merchant/state。多作用域同时存在时没有覆盖所有等值条件及排序的单一声明索引。|
|Q5/Q6 · JdbcQueries.queryNewestPage:122–199|数字时间戳:ID 使用双列边界；旧纯 ID 先在相同 type/owner/merchant/state 范围内回查时间戳，找不到直接空页。主查询取 id,payload,updated_at_ms；绑定顺序为 type、存在的作用域、两次时间戳和游标 ID、limit。|Q5 从主键候选再校验范围；Q6 对应 V4 的 type 或单作用域复合索引。queryNewest:118–119 委托同一实现，仅返回 items。|
|Q7 · JdbcQueries.searchCatalogIds:206–251|listing_state=PUBLISHED，merchant_state=ACTIVE，过期时间为空或晚于 activeAt；可选 scene/category/merchant/spu/saleMode、title 或 sku_code 模糊匹配、listing_id 大于游标；按 listing_id 升序 LIMIT，只返回 ID。|关键字用 ! 转义 !、%、_ 后再在两端加 %。普通 B-tree 未给这种包含搜索建立前缀查找能力。没有 price/库存大于零的 SQL 条件。缺 scene 或 category 会截断 public 索引连续等值前缀。|
|Q8/W3/W4 · JdbcQueries.claimOwner:258–265，JdbcRepository.claim:56–78、releaseClaim:81–90|命名空间和 key 点读；已有同 owner 成功、异 owner 冲突；不存在则插入，约束错误复查 owner；释放要匹配 namespace,key,owner，零行也返回。|unique_claim 主键。竞争时可有两次 SELECT 和一次 INSERT。释放不允许仅凭 owner 批删。|
|W1/W2 · JdbcRepository.save:29–51|expected=-1 且 version=0 插入，否则以主键及旧 version 作 CAS，写入新版本、作用域、状态、编码后的 payload、schema version、updated_at_ms；影响行数必须为 1。|旧 version 是主键命中后的条件。成功后同连接调用 JdbcCatalogProjection.sync:18–32；更新快照和多个二级索引的代价不等于一条业务命令的代价。|
|P1/P2 · CatalogProjectionDao.updateMerchantState:17–39|先查出商户全部 listing_id，按 ID 排序放入列表，再按主键逐个 addBatch 更新 merchant_state，空列表跳过。|ix_catalog_merchant 以商户开头，中间隔着 listing_state,scene；返回顺序不能从索引名推定。N 个商品对应一次候选查询和 N 个批参数；网络批次数依驱动。|
|P3/P4/P5 · 同 DAO:42–76|库存写 available_qty；清仓目标写类目、售卖模式、价格、过期时间、标题；批发目标写类目、SPU、SKU、价格、标题。均按 listing_id 更新。|投影主键。JdbcCatalogProjection.sync:22–29 用 stock/lot/offer 自身 ID 作 listing_id；无投影行时该更新影响零行，没有插入回退。|
|P6 · JdbcCatalogProjection.listingRow:35–64 → CatalogProjectionDao.upsert:79–104|Listing 保存先点读商户、库存和一种场景目标共三次，再 INSERT…ON DUPLICATE KEY UPDATE。插入填全列，重复键分支保留已有 available_qty 与 merchant_state。|W1/W2 + 3×Q1 + P6 是本条 Listing 保存路径。商品详情未全部驻留投影，P6 的存在并未消除列表回表。|
|K1–K4 · JdbcKeyRotation:21–37,41–74,76–165|K1 按敏感类型 IN，两个 SUM 分别数无合法信封和合法但 key 不匹配；K2 用同一 JSON 合法性与区分大小写的 key 条件取候选；K4 仅改 payload、按 type,id,version CAS，失败用 K3 重读 version,payload，最多三次尝试。|类型范围和复合主键可帮助缩小范围，声明索引无 payload JSON 表达式索引；K1 需计算候选行的 JSON。K2 每页 min(max(batchLimit,64),500)，每次调用从空 type,id 开始；更新上限 1 也可读入 64 个候选。K4 不推进业务 version/updated_at_ms。|

**DDL 索引清单。** 下列是迁移声明的 4 张应用表、4 个主键和 10 个二级索引。未标 DESC 的键列为默认升序。Flyway 自建历史表不计入这 14 个索引。

|表|索引名与完整键序|来源|
|---|---|---|
|aggregate_snapshot|PRIMARY(aggregate_type,aggregate_id)；ix_owner(aggregate_type,owner_id,aggregate_id)；ix_merchant(aggregate_type,merchant_id,aggregate_id)；ix_state(aggregate_type,aggregate_state,aggregate_id)|V1__market_aggregate_store.sql:3–17|
|aggregate_snapshot|ix_type_updated(aggregate_type,updated_at_ms DESC,aggregate_id)；ix_owner_updated(aggregate_type,owner_id,updated_at_ms DESC,aggregate_id)；ix_merchant_updated(aggregate_type,merchant_id,updated_at_ms DESC,aggregate_id)；ix_state_updated(aggregate_type,aggregate_state,updated_at_ms DESC,aggregate_id)|V4__aggregate_updated_at_index.sql:19–81|
|unique_claim|PRIMARY(claim_namespace,claim_key)|V1:18–23|
|market_schema_history|PRIMARY(version)|V1:24–28|
|catalog_projection|PRIMARY(listing_id)；ix_catalog_public(listing_state,merchant_state,scene,category,listing_id)；ix_catalog_merchant(merchant_id,listing_state,scene,listing_id)；ix_catalog_spu(merchant_id,spu_id,listing_state,listing_id)|V2__catalog_search_projection.sql:3–20|

历史行 updated_at_ms 默认 0，以 ID 稳定破同值。JdbcRepository.nextUpdatedAtMillis:18–21 在一个 JVM 内以 AtomicLong 递增，取时点在执行写语句前。跨进程、重启、事务提交顺序都没有这个单 JVM 序列的保证。快照 LONGTEXT 不是上述列表索引的覆盖列。上表只说明键序相容性，不能据此断言优化器一定选哪一项、是否 filesort 或实际 examined rows。

## 生产入口、事务与实际调用链

- **启动和就绪。** compose.prod.yaml:44,92–93 → Dockerfile:15–20 → MarketApplication.main:8–11。MarketConfiguration.runtime:55–72 装配 Hikari、先调用 MarketFlywayMigrator 再建 RuntimeWiring。代码默认最大 20、最小空闲 4、连接超时 5000ms，现场配置可能覆盖。RuntimeWiring:76–86 分池化 JDBC 和直接工厂，严格明文模式门禁调用 K1；116–119 可引导管理员，再调用 AuthorizationCases.migrateLegacyRoles:211–255。后者在一个只读快照按每页 200 扫 UserAccount、Merchant，按角色/成员检查，收集差异后按用户或成员另开写事务。启动成本除 Flyway 外还受这些行数影响。健康入口 ApiRouter:387–430、MarketConfiguration:134–140 → RuntimeWiring:187–211 的缓存探针 → JdbcUnitOfWork.healthy:126–130 的 Connection.isValid(2)，驱动内部报文不可从源码登记为固定 SELECT 1。
- **HTTP 分派。** MarketController.handle:22–48 → ApiRouter.handle:316 起。通知与供应商接口 327–349，身份 350–386，公开类目/店铺/目录/媒体 435–465，微信操作 470–508，身份面板、购物车、列表 509–535，供应商与报表 536–560，资源、核销、运单和证据 561–624，命令 625–649，人工任务及维护 650–689。CommandCatalog.standard:33–44 合并九个 registry。注册表达式中既有方法引用又有 lambda；sql-entrypoints.tsv 按每个命令精确到行。路由前鉴权及响应映射也可能读库，不能把一个 handler 等同于一个事务。
- **事务选择。** CatalogUnitOfWork.readOnly:11–12 转 readCatalog；JdbcUnitOfWork.readCatalog:99–123 为同一连接关闭自动提交、只读、REPEATABLE_READ，成功也 rollback 结束。回调可做多次非锁定查询。JdbcUnitOfWork.transact:50–78 为显式 READ_COMMITTED，成功 commit，回调异常 rollback；识别 1213 后整段回调最多共三轮，1205 映射成可重试业务错误但不走同一个内部循环（154–163）。普通查询与显式锁读分别经 Q1/Q2。不能把写事务内的分页计算当成跨页 RR 快照。
- **命令公共尾部。** CaseSupport.write:128–159 在写事务里查用户及 CommandReceipt，已有回执经 authorizedReplay，再做授权；新命令执行 guard、业务动作，executeAndRecord:182–190 保存 CommandReceipt 和 AuditEntry。emit:209–212 条件写 OutboxEvent。异常恢复路径可另开只读事务核对已提交回执。业务动作、审计、回执和同事务内发件箱各有独立 W1/W2；重放不能按首次成功路径计数。
- **交易写入。** RuntimeWiring:132–136 注入共享当前 Repository 的三个事务适配器。CheckoutCases.place:230–350 → TransactionalCheckoutStockRepository.lockForReservation/reserve:21–27 做 Q2/W2/P3；用报价时锁及更新报价，写 StockReservation 和 TradeOrder，按分支改购物车。TransactionalPaymentReservationRepository.lock/confirm:17–24 锁预留并按版本写回。TransactionalShipmentRecordingRepository.recordSupplierShipment/insertShipment:17–30 先 Q8 找派单，再 Q2/W2，另 W1 写运单。第二行库存失败、发运后段失败都要求整个已有事务回滚。
- **跨事务操作。** ReconciliationCases.reconcile:33–65 先只读验证权限/回执并计算快照，之后走 CaseSupport.write 持久化结果，内部有重新计算分支；133、201、219 的付款/退款分页在 Java 按业务时间筛选。EvidenceCases.upload:45–104 分前置重放判断、文件发布和数据库提交、失败后的锁读复核；数据库回滚自身不能撤销文件。WechatPaymentCases.executeRefund:274–303 及后续 361–396、WechatShippingSyncCases.sweep:140–151 将渠道交互与本地状态事务分段。不能用一次 commit 证明外部操作完成。
- **后台调度。** MarketConfiguration.JobRunner.tick:168–186 默认间隔 30 秒，依次 expire、dispatch、条件执行微信支付与发货 sweep。ApiRouter:650–664 提供人工触发，LocalServer:140–170 是另一个运行入口。ReliabilityJobs.expire:86–141 对 PENDING_PAYMENT/CLOSING 订单按 ID 每页 100，expireAfterSales:144–180 同样扫 REJECTED/RETURN_REQUIRED；逐页各开只读事务，符合条件的记录进写事务复核。截止时间在 payload 中，早期未到期行也会被读。
- **有检查点的扫描。** JobScan.due:20–65 在只读事务用 Q8 读 schedulerScanAfterId，Q4 按 type/state/id 取至多 100 条一批，Java 判断到期，按实际消耗的最后一条记位置。独立写事务用 Q8/W4/W3 尝试推进或清空；到尾再从头，排序在候选集内。ReliabilityJobs.dispatch:30–84 对 NEW/DEAD 各看最多 500 行、选 100/10 条，再写 inbox/outbox；WechatCompensationJob:36–88 对 PENDING 支付及 EXECUTING/UNKNOWN 退款各按 20/20，另全扫 ABNORMAL 退款计数；WechatShippingSyncCases:110–151 对 PENDING/FAILED 各用 50/500，再逐候选预留、外部发送和提交结果。仅检查点成功与业务已消费之间没有原子保证，重新扫到后仍须复核。
- **维护。** PlatformMaintenanceCases.encryptionStatus/reencrypt:17–49 先只读鉴权，轮换上限夹在 1–1000；轮换页连接显式自动提交，随后单独 K1 得剩余量，再单独事务保存审计。例：第 2 行 CAS 连败，之前第 1 行成功的改写已提交；不能把本次调用的失败等同于整批撤销。

## 分页语义与读放大

|路径|排序、终止与读量|
|---|---|
|基础列表和新近列表|Repository.Query:5–12 接受 1–500，all() 是上限 500 的单页。Q4 为排他的 id>after；Q6 为时间降序且同时间 ID 升序。源码谓词 `t<=T AND (t<T OR id>I)` 等价于 `t<T OR (t=T AND id>I)`。ReadRepository.CompositeCursor.tryParse:36–53 以首个冒号分隔，非数字、溢出或空后缀退回旧 ID 路径，旧锚点不存在/越权返回空页。有效复合锚点不查行，仍对结果应用作用域。满页返回游标，下一页可以为空；没有 LIMIT+1 探测。|
|跨请求变化|复合游标携带读取当时的旧时间，锚点随后上移不会改变边界。反例：尚未出现的下一页商品在两次请求之间更新到锚点前，后页可能漏掉它；纯 ID 锚点自身被更新时，回查到的是新时间。每个请求的 RR 只在本回调中有效。|
|通用资源列表|ResourceQueryService:29–33,125–237,253–323。orders/payments/vouchers/refunds/aftersales/invoices/reviews/audit/reconciliation/shipments/dispatches 用 Q6，其他视图用 Q4。作用域和 state 能下推；订单关联、可见场景、供应商集合等在 Java 过滤。每批取 100，凑足 100 个可见对象或耗尽；半批返回用最后一个已接纳对象的游标，内部续扫用最后一个已扫描对象。若前 1,000 个候选均不符合 orderId，会先解码这 1,000 个。ReadView:34–67 给出视图→聚合类型。|
|公开目录及详情|CatalogReadRepository.CatalogQuery:10–16 接受 1–200。CatalogQueryService.catalog:106–148 每批 100 个投影 ID，过滤后补页，返回 listing ID 游标；activeAt 在每轮构造参数时重新取时。publicView:249–323 除五次点读还有 CommandValidation.categoryAllowed:23–49 逐层读类目、代发读供应商、混批读策略。detail:152–230 同商户同 SPU 每批至多 100，累计到 500 就停，再按去重 ID 分块读取 Listing、Offer、Inventory，逐条校验并对留下的 SKU 排序。501 个可见兄弟 SKU 时该数组至多包含 ID 扫描顺序的前 500 个候选；这是截断后排序。|
|旧库存和购物车|CatalogQueryService.applyLegacyAvailability:237–245 对页内疑似库存统一调用 LegacyStockReview.pausedStockIds:43–66。loadMerchantHistory:66–125 分商户扫已退款售后、旧退库审核、已确认预留，每页 200，并按引用批读退款/订单。历史量不受商品页长限制。cartView:343–513 按商户、购物项分两轮读取上架、报价、库存并校验供应商与类目。|
|权限与 enrich|AccessPolicy:166,187,232,251 分页读商户、ACTIVE 供应商、角色绑定以解析作用域，鉴权本身可产生多页。ResourceQueryService:243–250 批取订单组装派单，326–386 批取 offer/lot/stock/merchant/storefront，389–421 全局扫 ACTIVE 自提点给本页商户计数，424–446 批取 lot，449–558 批取订单、退款并组装售后。Q3 的 200 个参数限制是每种类型每批的上限。|
|仪表盘与报表|DashboardQueryService.dashboard:31–168 在单一只读快照按权限选多个类型，financialMetrics:211–249 与 scanAll:260–272 每 200 条累积后 Java 按窗口、状态、金额聚合。一个很窄的时间窗仍可能读取商户完整历史。SupplierReconciliationQueryService.report:22–177 依次分页扫描 Supplier、Shipment、FulfillmentDispatch（100/页），逐派单 find 订单，时间筛选在应用层。同商户多派单可重复点读。ReconciliationCases:133–141,201–230 再按账单时间筛已入账付款/退款。|
|其他历史读与写前查|PaymentCases:135,148,169 按 owner 等条件扫凭证；InvoiceDocumentBindings.visitLegacyDocuments/scan:170–203 按类型每页 200 读历史文档及回执，visitFile:189–193 可点取证据；LegacyStockReview:230–238,284–305 可扫盘点人订单及历史审核。有 LIMIT 的单条 SQL 可在一个写操作内反复执行直到无剩余页。|

## 迁移、备份、恢复与辅助 SQL

- MarketFlywayMigrator.inspectSchema:98–121 先 M1 列库内表；空库或已有 flyway_schema_history 时走框架管理；其余需包含已知表且只含白名单表，M2 取 market_schema_history 的 MAX(version)。合格存量再查 M3 列名、M4 按 SEQ_IN_INDEX 查主键、M5 查 DISTINCT 二级索引名，按 V2–V4 追加条件；migrate:73–93 决定 baseline 并委托 M6。MAX 不证明历史版本连续；containsAll 不检查列类型或所有约束。已有 Flyway 历史时不走这套存量结构检查。
- V1:3–31 建三表并 INSERT…SELECT WHERE NOT EXISTS 历史行。V2:3–24 建目录投影并登记版本。V3:3–21 查 information_schema.COLUMNS，SET 变量选择加 payload_schema_version（旧行默认 1）或 DO 0，经 PREPARE/EXECUTE/DEALLOCATE 执行后登记版本。V4:3–85 同法加 updated_at_ms，以及四轮 information_schema.STATISTICS 查索引名和条件 DDL，最后登记版本。sql-statements.json 逐条列出，各版本号是应用历史，与 Flyway 自有历史表分开。
- tools/backup_market.py:276–284 的 B1 只导出 Evidence 的行 ID、payload ID、storageKey、长度、摘要及加密标志，在 369、397 各执行一次；371–391 独立执行带 --single-transaction 的 B2 整库逻辑导出，394–400 归档文件、比较前后引用清单摘要并复核文件。两次 B1 和 B2 属于三个独立数据库操作，单事务保证只覆盖 dump 内部。Evidence 占 E 行时仅两次清单就返回 2E 个记录，另有全库导出。
- tools/restore_verify.py:698–725 B3/B4 分别读有效及直接授权，938–964 B5 新建临时库、B6 导入校验过的 SQL；988 调用 Java 校验器，1017–1025 只在本进程成功建库后 B7 清理。SQL 安全解析器中的关键字和恶意归档夹具不算生产执行语句。
- RestoreIntegrityVerifier.verify:49–53,65–124 有测试库名门禁；V1/V2 分别全表 COUNT(*) 与按 JSON 标记 COUNT(*)。严格条件下另运行 K1，遍历 AggregateTypes.ALL:36–43 的每个类型，以 Q4 每 200 条解码，Evidence 还比文件长度与散列，最终比较解码总数。代理连接复用同一物理连接，但每页 uow.readOnly 都结束独立事务；一致性依赖演练库离线。标记计数本身不足以证明确实能解密。
- 验证工具另有环境准备和直接观测。verification/probes/disposable_model_mysql.py:39–86 涵盖临时实例初始化、版本查询、用户授权、建库及导入被测版本的迁移；model_recovery.py:73–120 再导入、复查计数、校验轮换前后摘要数量与版本、删除演练库。ModelMigrationProbe.checkSchema:169–181 查 DATABASE() 与两表计数，encryptedSnapshotDigests:184–209 采集快照摘要及 claim 三元组。测试用数据库创建/删除、夹具更新、权限配置和验证查询另以 test-sql 标出，不把示例账户、连接值或行内容写入台账。

## 源码中可定位的断言

|对应语句或路径|断言位置与可支持的结论|
|---|---|
|W1/W2/Q1/Q2/Q8/W3、提交/回滚|MySqlVerification.main:45–89 的 M001–005 检查插入回读、故障后快照和 claim 都不存在、显式版本、过期 CAS、异 owner 冲突。90–126 的最后一件库存并发；139–171 的第二行库存失败后复核前行预留和报价 claim；172–228 的运单与付款后段失败；244–283 的持锁期间只读能读旧值、禁止只读保存，提交后读到新值。497–536 断言竞争 1 胜 7 冲突。|
|业务写入、重放与隔离|MySqlVerification:394–432 测并发同幂等键；AccountDeletionConcurrencyIT:758–771,809–822 用闩锁断言同一 UserAccount 锁互斥。Phase2Pr01ConcurrencyIT:161–169 比较允许/拒绝分支库存；Phase2Pr02SnapshotIsolationIT:133–136,174–183,222–229 检查 SKU 冲突及供应商/类目变更的库存结果；Phase2Pr03PaymentFundsConcurrencyIT:145,194 分别断言收款关系、银行认领各只有一个成功；InvoiceClaimConcurrencyIT:71–82 验正文档认领、重放和败者状态。|
|Q7/P1–P6/Q3、列表快照|MySqlVerification:323–355 断言目录和详情各只借一次连接，续页 ID 正确、尾页游标为空，另一连接暂停商户后同一只读回调仍见 ACTIVE、批取两条，外部后续读取见 0 条。433–487 写入竞争及人为构造不同投影列，断言 Listing 重写未覆盖库存/商户状态。CoreVerification:3535–3544 对 enrich 断言一次读事务、至少四次 findAll；LegacyCatalogAvailabilityTest:25–43,59–61 对旧库存特定样本断言三类历史页各一次、盘点后跳过历史查询。这些计数口径互不替代。|
|Q4/Q5/Q6|MySqlVerification:903–926 断言首/次/空页、旧 ID 延续、普通 ID 升序；929–947 在锚点更新后继续复合游标，下一页仍是两个预期 ID，再下一页空且游标空；949–963 断言跨 owner、缺失或无效旧锚点得空。没有由这些断言推出跨请求快照、实际索引命中或任意多作用域组合性能。|
|后台、报表、恢复性|JobCursorRecoveryTest:39–41,58–61,80–81,135–145,254–255 分别检查重建 worker 后越过前页、DEAD 重投、两次异常计数 21、并发只上传一次、支付扫描续跑。MySqlVerification:717–767 与 869–876 对账；5,000 行样本断言 MATCHED、4,500 付款和 500 退款。条数断言没有给出 rows examined 或时延分布。|
|K1–K4、B1–B7、V1–V3|PiiEncryptionAndBackupIT:288–297 检查 JSON 与敏感标记，367–378 检出明文/旧密钥，413–420 检查 CAS 耗尽及一次重试成功，482–504 检查轮换剩余数与结果，539 检查业务版本；674–813 覆盖拒绝恢复及碰撞保留，890–909 断言清单校验、3 个证据文件、密文计数及临时库清理。EvidencePublicationIT:151–163,229–244,339–341 检查证据、回执、审计与文件在未提交/失败分支的对应。|
|M1–M6、DDL|FlywayMySqlIT:60–69,91–96,103–122 检查重跑迁移数为零、冷启动四版、存量 V2/V3 补迁及列存在；130–135,156–167,181–206 包含陌生库、缺列/缺索引、部分 V3 恢复及残缺投影/假 V4。未直接断言带业务数据的 V1 投影回填、二级键列序/方向或优化器计划。|

## 证据边界

本次实际执行的是固定 HEAD 核对、静态类型分析、台账生成及独立一致性断言。TSV 中的上游边表示可达候选；同一个方法的互斥分支、不同覆写、lambda、事务失败与重试不能串成一次请求的 SQL 跟踪。参数、夹具字符串及测试授权值已省略或脱敏，动态 SQL 从外部导入时只登记委托点。部署 schema、库内分布、驱动批重写、Flyway 内部发出的实际 SQL、MySQL 隔离配置和执行计划均未现场采集。未连接生产或演练数据库、未运行共享构建或测试套件。性能实测由委托人负责。
