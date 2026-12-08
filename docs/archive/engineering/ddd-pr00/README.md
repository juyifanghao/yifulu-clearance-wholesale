> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# PR-00　易富路 DDD 架构整改基线

审查对象为 origin/main 的 750b96789d1319a61baa021f16fcbdd98937d1b2。小傅哥 xfg-ddd-skills v2.2.4 对应 aca0123726500026f508245b7e7b6cf6575d1246。采用 AGENTS.md 的七模块单体、SDD-000～014 的现行契约。SDD-015/016 及候选 B2B P0 只用于识别演进边界。

[139 个正式源码文件](source-index.md) · [依赖图](dependencies.md) · [73 个写命令](commands.md) · [28 个返回模型及专用路由](response-surface.md) · [输入资料](inputs.md)

## 调用链

| 场景 | 当前调用及事务边界 |
|---|---|
| 预览与下单 | MarketController → ApiRouter → CommerceCommandRegistry → CheckoutCases.preview/place → CaseSupport.write → UnitOfWork.transact → JDBC 快照、回执和 Outbox → ApiRouter.ok。预览校验可售，place 复核依赖版本、按 stockId 排序锁库存并预留。 |
| 银行与微信收款 | PaymentCommandRegistry → PaymentCases；微信专用路由 → WechatPaymentCases → WechatPayPort。同一事实可直接返回。符合状态、付款时刻及预留有效期条件才确认库存并派单；迟到款保留支付事实并将订单转为支付异常。未知关单可能向调用者返回错误，后续 sweep 再查渠道。 |
| 售后与退款 | AfterSalesCommandRegistry 或微信回调 → AfterSalesCases.applyRefundFact → RefundBudget、TradeOrder、Shipment、InventoryItem、RefundOrder、发票及代发任务；事务提交后由 Outbox 投递。 |
| 读模型 | ApiRouter → QueryFacade → ResourceQueryService → ReadAccessPolicy、ReadRepository → 按角色投影列表或详情。命令回执的返回路径独立。 |

## 发现与验收风险

### 01　买家命令返回内部成本（高）

触发条件：代发成交行固化了非空供应成本，预览或下单成功。幂等命中会恢复旧结果，再走同一响应边界。
影响：成本可随首响和旧回执进入买家 JSON。R408 证明内部样本为 1200 分、买家订单详情被遮蔽。售后列表的嵌套订单是另一条输出路径。命令分支和回执分支为静态追踪。
处理：按用例投影买家 DTO。保持回执内部快照，重放后应用同一投影。首批覆盖买家取消、微信关单和售后列表嵌套订单，商家查询保留其既有权限。

证据：[CommerceCommandRegistry.java L25](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/CommerceCommandRegistry.java#L25) `new CommandSpec<>("checkout.preview", Commands.Preview.class, checkout::preview),`；[CheckoutCases.java L137](../../../../market-case/src/main/java/com/yifulu/market/cases/CheckoutCases.java#L137) `offer.supplierCostCents()));`；[ApiRouter.java L602](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L602) `Object out = handler.invoke(actor, r.headers().get("idempotency-key"), payload);`；[ApiRouter.java L881](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L881) `return json(200, Map.of("requestId", id, "data", sanitize(s.codec.parse(s.codec.encode(value)))));`；[CaseSupport.java L153](../../../../market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L153) `return codec.decodeSnapshot(prior.resultJson(), type);`；[ResourceQueryService.java L480](../../../../market-case/src/main/java/com/yifulu/market/cases/ResourceQueryService.java#L480) `private TradeOrder maskOrderSupplierCost(TradeOrder order) {`。

### 02　HTTP 字段授权依赖字段名排除（高）

触发条件：任何命令结果增加 record 组件，或结果包含嵌套 record。
影响：公共正常响应先序列化完整结果；动态 Map 和 JSON 字符串有不同的审查边界。直接返回对象包含字段不等于每个已授权角色发生泄露。
处理：以命令、主体、用途建立字段许可矩阵，嵌套对象也声明 DTO；保留认证 token 和授权轮换密钥等专用响应的单独契约。

证据：[ApiRouter.java L894](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L894) `private Object sanitize(Object value) {`；[RecordJsonCodec.java L102](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/json/RecordJsonCodec.java#L102) `map.put(c.getName(), c.getAccessor().invoke(v));`；[CommandSpec.java L9](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/CommandSpec.java#L9) `Object apply(Actor actor, String idempotencyKey, C command);`；[ResourceQueryService.java L38](../../../../market-case/src/main/java/com/yifulu/market/cases/ResourceQueryService.java#L38) `public Aggregate resource(Actor actor, String kind, String id) {`。

### 03　存储类型绑定 Java 简名（高）

触发条件：给已登记聚合改 Java 简名。只改包名则不改变 getSimpleName 的值。
影响：已有 MySQL/File 快照会失去反向映射，相关恢复和读取路径受影响。
处理：先引入与现存值逐字相同的业务类型编码和双向唯一性测试，使用旧库/文件作为只读输入，再改类名。

证据：[AggregateTypes.java L30](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/AggregateTypes.java#L30) `return type.getSimpleName();`；[AggregateTypes.java L33](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/AggregateTypes.java#L33) `return ALL.stream().filter(x -> x.getSimpleName().equals(name)).findFirst()`。

### 04　幂等、审计、事件共用简名（高）

触发条件：重命名历史命令的返回类型，或改请求字段后重复相同业务命令。
影响：旧回执可能出现类型或指纹冲突。审计、Outbox 和评审记录可能出现两个类型标识。
处理：固定用户、内部命令码和幂等键构成的回执身份，另保留供应商发货的供应商与外部运单键、授权前置及冲突后回读。固定审计和事件类型字典，保留旧指纹算法和旧载荷解码，逐条核对消费者。

证据：[CaseSupport.java L119](../../../../market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L119) `String fingerprint = security.hash(codec.encode(payload));`；[CaseSupport.java L152](../../../../market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L152) `require(prior.resultType().equals(type.getSimpleName()), "IDEMPOTENCY_TYPE_CONFLICT");`；[CaseSupport.java L156](../../../../market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L156) `tx.save(new OutboxEvent(id("evt"), 0, aggregate.merchantId(), eventType, aggregate.getClass().getSimpleName(),`；[PaymentCases.java L231](../../../../market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L231) `s.recordReview(tx, a, confirmed.merchantId(), PaymentOrder.class.getSimpleName(),`。

### 05　字段名称与旧快照、加密范围耦合（高）

触发条件：改 record 组件名或敏感类型名，再读取旧快照或执行轮换。
影响：快照映射使用组件名；密文认证绑定历史类型和 ID。类名变化还可能改变新写入的加密分类。
处理：分别冻结字段键、历史 upcast 和 AAD 字节；覆盖旧密文、新写、轮换、备份恢复和幂等回执。正常请求继续严格校验。

证据：[RecordJsonCodec.java L273](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/json/RecordJsonCodec.java#L273) `boolean keyPresent = m.containsKey(rc.getName());`；[SnapshotUpcasters.java L30](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/json/SnapshotUpcasters.java#L30) `.register(Cart.Item.class, renameField("offerId", "listingId"))`；[AggregateEnvelopeCipher.java L368](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/security/AggregateEnvelopeCipher.java#L368) `return type != null && SENSITIVE_TYPES.contains(type.getSimpleName());`；[AggregateEnvelopeCipher.java L407](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/security/AggregateEnvelopeCipher.java#L407) `aes.updateAAD(aadBytes(aggregateType, aggregateId));`。

### 06　混批、定价与运费分散（中）

触发条件：修改混批起订豁免或商品运费规则时，要同时维护预览、购物车展示和领域校验。
影响：购物车展示、报价说明与可成交金额可能漂移。加购允许先凑单，有独立语义。
处理：先提取纯混批判定，随后按清仓/批发提取报价计算；固定同 SPU 最高运费、跨 SPU 累加、自提零运费的对照用例。

证据：[MixedBatchPolicy.java L19](../../../market-domain/src/main/java/com/yifulu/market/domain/wholesale/MixedBatchPolicy.java#L19) `boolean effectiveWaive = waiveSkuMinimum && offers.size() >= 2;`；[CheckoutCases.java L128](../../../../market-case/src/main/java/com/yifulu/market/cases/CheckoutCases.java#L128) `boolean waive = !offer.mixedGroupId().isBlank()`；[CatalogQueryService.java L407](../../../../market-case/src/main/java/com/yifulu/market/cases/CatalogQueryService.java#L407) `&& selectedGroupOffers.getOrDefault(offer.mixedGroupId(), List.of()).size() >= 2`；[CheckoutCases.java L154](../../../../market-case/src/main/java/com/yifulu/market/cases/CheckoutCases.java#L154) `feeByProduct.merge(offer.spuId(), offer.deliveryFeeCents(), Math::max);`；[CartCases.java L185](../../../../market-case/src/main/java/com/yifulu/market/cases/CartCases.java#L185) `boolean waiveMinimum = !offer.mixedGroupId().isBlank()`。

### 07　退款分配与跨聚合记账在同一方法（高）

触发条件：确认部分退款、部分发货、自提待交付或在途售后。
影响：修改数量归属可能影响退款余额、可补库存和发货记录。当前代码的排序和锁序属于现行业务保障。
处理：申请阶段的金额比例、尾差和运费已由 RefundBudget.reserve 确定。确认阶段提取履约数量分配，消费已持有 allocation；保留原事务和写序；用不可整除金额、并发确认、重复事实和库存额度反例校验。

证据：[AfterSalesCases.java L293](../../../../market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L293) `private RefundOrder applyRefundFact(Repository tx, Actor a, RefundOrder refund, long amount, String external,`；[AfterSalesCases.java L339](../../../../market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L339) `int fromUnshipped = Math.min(confirmedQty, genuinelyUnshipped);`；[AfterSalesCases.java L365](../../../../market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L365) `int fromInTransit = Math.min(rem, inTransitAvail);`；[AfterSalesCases.java L376](../../../../market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L376) `tx.save(stock.recordRefundAllowance(quotaEntry.getValue()), stock.version());`；[AfterSalesCases.java L446](../../../../market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L446) `result.sort(Comparator.comparing(Shipment::id));`。

### 08　运营用例包含证据与两种对账算法（中）

触发条件：修改上传可见性或渠道账单匹配。
影响：无关的文件访问控制和账务匹配共享一个修改单元；旧汇总对账需保留。
处理：拆出账单匹配计算；保留证据授权和差异记录的原始语义、输入窗口和幂等键。

证据：[OperationsCases.java L76](../../../market-case/src/main/java/com/yifulu/market/cases/OperationsCases.java#L76) `public Evidence authorizedEvidence(Actor a, String id) {`；[OperationsCases.java L283](../../../market-case/src/main/java/com/yifulu/market/cases/OperationsCases.java#L283) `private ReconSnapshot computeLegacySummaryReconciliation(`；[OperationsCases.java L350](../../../market-case/src/main/java/com/yifulu/market/cases/OperationsCases.java#L350) `private ReconSnapshot computeLedgerReconciliation(`。

### 09　收款与履约任务创建耦合（中）

触发条件：支付确认需要派发代发单，微信关单与补偿任务处理未知渠道状态。
影响：拆解时若移动 claim 或提前执行外部副作用，会引入双写、重复派发或假成功。
处理：分离渠道事实处理与补偿遍历，派单仍在原事务内唯一认领；模拟与实付分别验收。

证据：[PaymentCases.java L320](../../../../market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L320) `private void createSupplierDispatches(Repository tx, Actor a, TradeOrder order) {`；[PaymentCases.java L335](../../../../market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L335) `tx.claim("orderSupplierDispatch", claimKey, dispatchId);`；[WechatPaymentCases.java L396](../../../../market-case/src/main/java/com/yifulu/market/cases/WechatPaymentCases.java#L396) `public synchronized Map<String, Integer> sweep() {`；[WechatPaymentCases.java L313](../../../../market-case/src/main/java/com/yifulu/market/cases/WechatPaymentCases.java#L313) `var resolved = after.applyRefundFact(tx, a, r, amountCents, normalizedRef, effectiveRefundedAt);`。

### 10　通用写仓储可触及所有聚合（高）

触发条件：新增用例取得 Repository，或 HTTP 技术端点直接持有工作单元。
影响：类型系统无法限制可读写的域。现有角色校验仍有效，宽接口本身不能证明已发生租户越权。
处理：先给结算定义窄读/预留能力，在同一个现有事务上实现；逐步禁止 Trigger 引用写仓储，保留权限、锁顺序和失败回滚。

证据：[Repository.java L32](../../../../market-domain/src/main/java/com/yifulu/market/domain/shared/Repository.java#L32) `void save(Aggregate aggregate, long expectedVersion);`；[ReadRepository.java L7](../../../../market-domain/src/main/java/com/yifulu/market/domain/shared/ReadRepository.java#L7) `<T extends Aggregate> Optional<T> find(Class<T> type, String id);`；[ApiRouter.java L650](../../../../market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L650) `tx.save(new com.yifulu.market.domain.operations.Records.AuditEntry(`；[JdbcUnitOfWork.java L614](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/JdbcUnitOfWork.java#L614) `private void syncProjection(Aggregate a) throws SQLException {`。

### 11　JDBC 实现合并了事务重试、轮换、读分页、写快照和投影（中）

触发条件：调整锁策略、轮换或商品投影。
影响：切错连接边界会令投影与快照提交不同步；分页修改可能影响历史游标。
处理：先分出无状态 SQL 映射和投影写入，同一个 Connection 执行；独立比较 File/MySQL、旧游标、冲突、回滚和恢复。

证据：[JdbcUnitOfWork.java L87](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/JdbcUnitOfWork.java#L87) `private static boolean isDeadlockConflict(Throwable t) {`；[JdbcUnitOfWork.java L303](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/JdbcUnitOfWork.java#L303) `private String encodeAggregate(Aggregate a) {`；[JdbcUnitOfWork.java L588](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/JdbcUnitOfWork.java#L588) `public void save(Aggregate a, long expected) {`；[JdbcUnitOfWork.java L614](../../../../market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/JdbcUnitOfWork.java#L614) `private void syncProjection(Aggregate a) throws SQLException {`。

### 12　长作用域单字母命名（低）

触发条件：开发者维护预览或提交订单，需同时区分挂牌、批发报价、议价单和 ID。
影响：价格单位、订单级与行级数据容易误读。只改局部变量与改 record 组件的风险不同。
处理：在业务变更之外单独改局部名字。金额使用 Cents，数量映射显式标注 key，enum 表示值沿用现有 wire code。

证据：[CheckoutCases.java L102](../../../../market-case/src/main/java/com/yifulu/market/cases/CheckoutCases.java#L102) `var o = tx.get(WholesaleOffer.class, l.targetId());`；[CheckoutCases.java L68](../../../../market-case/src/main/java/com/yifulu/market/cases/CheckoutCases.java#L68) `String quotation = pick.quotationId() == null ? "" : pick.quotationId();`；[CheckoutCases.java L132](../../../../market-case/src/main/java/com/yifulu/market/cases/CheckoutCases.java#L132) `long unit = offer.unitPrice(qty, waive);`；[MixedBatchPolicy.java L20](../../../market-domain/src/main/java/com/yifulu/market/domain/wholesale/MixedBatchPolicy.java#L20) `long total = 0;`。

### 13　浏览器红冲基线有失败（中）

触发条件：本次在独立 MySQL 执行财务登记红冲。B005 选取列表首项并在提交后固定等待 600 ms。
影响：读取到 RED_FLUSH_REQUIRED，期望 RED_FLUSHED；现有证据不能区分选错行、响应未完成和业务拒绝。
处理：按目标发票定位，等待对应命令响应并核对 ID、状态及最终持久化；保留原断言，重复执行。

证据：[live-behavioral-e2e.cjs L1953](../../../../verification/js/live-behavioral-e2e.cjs#L1953) `await finPage.waitForTimeout(600);`；[live-behavioral-e2e.cjs L1963](../../../../verification/js/live-behavioral-e2e.cjs#L1963) `invAfterRedFlush.state,`。

## 分批实施与合并顺序

各批次从已通过门禁的前置提交创建独立分支及工作树，使用 squash PR。表中的每一批均需审查实际 diff，固定提交重新跑门禁。

| 批次及前置 | 首个可验收交付 | 门禁与回滚 |
|---|---|---|
| 00 基线 | 源码、命令、依赖、执行证据和整改排序 | 校验路径和数量，保留失败证据。文档可独立回退。 |
| 01 输出边界，依赖 00 | 优先买家预览/下单及所有返回相同模型的入口。独立 RequestDTO/ResponseDTO，保留 requestId、公开字段、错误码和幂等键。逐域扩展至 73 个命令和读视图。 | 新执行及历史回执、买家与授权商家、跨租户拒绝、递归字段许可、客户端与契约差异。优先前向修正，禁止回滚到披露成本的版本。 |
| 02 持久化标识，依赖 00 | 冻结当前业务类型值，统一快照、回执、审计、Outbox、加密判定与 AAD。 | 用旧版本生成 File/MySQL 明文与密文 fixtures，旧回执、轮换、备份恢复和双版本读写通过后再开放重命名。 |
| 03 混批和运费，依赖 01 | 用纯领域逻辑生成解释一致的结算结果，保留加购暂存语义。局部命名单独提交。 | 混批单/双 SKU、整数分、同 SPU 运费、议价有效期、并发改价、旧快照回放；撤回计算实现可使用原模型。 |
| 04 窄仓储和包迁移，依赖 02、03 | 按 trade/wholesale 建立 adapter/repository、model 与 service。选一个事务用例验证后扩展。Infrastructure 的 adapter/port、gateway/dto、dao/po 随实际 I/O 迁移。 | 同一连接事务、锁顺序、库存守恒、失败注入、跨店隔离、旧数据；无物理迁表。 |
| 05 售后分配，依赖 02、04 | 提取纯退款分配，原 Case 保留加锁、幂等、记账与 Outbox。 | 随机边界与真实 MySQL 并发；数量及金额守恒；部分发货、不可整除、重复渠道事实。 |
| 06 支付、运营及 JDBC，依赖 05 | 银行与微信事实应用、调度、证据读写和对账各自成批，逐个 adapter 迁移。 | 未知状态查单、崩溃恢复、账单两种模式、历史游标、原子投影、密钥轮换、审查回滚。 |
| 贯穿门禁 | 每个已迁移域建立独立 DTO、稳定类型和层间访问检查，增量收紧；红冲基线另开测试修复。 | 完整 CI 与 MySQL、浏览器均通过后合并。保留主线未提交的命名草稿在原工作区。 |

## 本次执行

- Maven 3.8.8 / Java 17，clean verify 成功，Surefire 9/9。
- 独立本机 MySQL 8.0.31 实例创建专用测试库，应用 V1–V4，执行 -Pmysql-it verify。Failsafe 5/6 通过。MySqlVerification 19/19，通过的 IT 包括账户删除并发、Flyway、加密备份和 Spring 冒烟。
- 真实 Chrome + Spring + MySQL 环境 B001–B009 为 8/9，B005 失败。这一轮完整 mysql-it 构建失败。CI 后续独立执行的结果需要另外记录。
- 正式源码和契约扫描覆盖整棵树。字段反射覆盖静态 record 成员；动态 Map、字符串快照以及不同身份的所有组合尚未逐项运行。上述缺陷结论区分执行观测和静态追踪。
- 本批仅交付审计。真实支付、生产部署和业务签收没有执行。
- 本地控制台重建、生成物 diff、客户端检查、HTTP 重启、spawn 浏览器与交付检查未在本次基线命令中单独验收。CI 应按 quality-gate.yml 逐步记录，合并门禁仍包括 CI 成功和审查通过。

## 独立审查补充证据

- 售后嵌套单的所有者分支。[ResourceQueryService L413](../../../../market-case/src/main/java/com/yifulu/market/cases/ResourceQueryService.java#L413) `if (order != null && !order.ownerId().equals(actor.userId())) {`
- 买家撤单。[PaymentCases L285](../../../../market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L285) `public TradeOrder cancel(Actor a, String key, Commands.OrderId c) {`
- 微信关单。[WechatPaymentCases L169](../../../../market-case/src/main/java/com/yifulu/market/cases/WechatPaymentCases.java#L169) `public TradeOrder close(Actor a, String id) {`
- 常规回执定位。[CaseSupport L120](../../../../market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L120) `String receiptId = security.hash(actor.userId() + "\n" + command + "\n" + key);`
- 供应商发货独立回执。[FulfillmentCases L114](../../../../market-case/src/main/java/com/yifulu/market/cases/FulfillmentCases.java#L114) `var prior = tx.find(CommandReceipt.class, receiptId);`
- 先持有退款金额分配。[RefundBudget L62](../../../market-domain/src/main/java/com/yifulu/market/domain/trade/RefundBudget.java#L62) `public Reserved reserve(List<OrderLine> lines, Map<String, Integer> requested, boolean freight, long freightTotal) {`
- 生成器 [ApiSchemaExporter.java L104](../../../../verification/java/com/yifulu/market/verification/ApiSchemaExporter.java#L104) 使用无字段约束的 data。
