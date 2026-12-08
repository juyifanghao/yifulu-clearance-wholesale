> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# PR-DB-00 存储模型独立复审

**基线**　2026-11-30，`C:\Users\Profe\.codex\worktrees\phase3-db-audit\yifulu-clearance-wholesale`，提交 `fe5058d4ff692cd088a3454bac2ae4ee85d04d74`。本报告给出静态复审与拟议 ADR。源码、迁移及测试断言按该提交定位。没有访问业务库、证据文件或密钥，没有执行构建、测试、迁移、备份或性能采样。下文的数量均为源码清点；查询计划、线上存量、大小分布、时延与保留期限均待独立证据。

**评审意见**　现行写入依赖同一事务内的聚合版本、唯一认领、回执和审计。可以先修正和核验现有目录投影的关联语义；新投影的首选验证对象是有明确账期、渠道和收款范围的对账读。选择性迁移权威写表应逐域举证。以下三处会直接改变迁移验收口径。

| 编号与优先级 | 触发条件和可观察后果 | 验收断言与当前证据 |
|---|---|---|
| ST-01 高，条件性投影错误 | 挂牌 L 指向库存 S、报价 O，三者 ID 不同。首次建行按引用取值，之后更新 S、O 却以各自 ID 匹配 `listing_id`；可能漏更新 L，遇到同名其他挂牌还可能误更新。改标题后旧关键字可能仍命中，新关键字可能漏检。 | `Listing.java:9–15`、`JdbcCatalogProjection.sync/listingRow:18–64`、`CatalogProjectionDao.updateAvailableQuantity/updateWholesale:42–75`、`JdbcQueries.searchCatalogIds:230–242`。常规创建常取同 ID（`ListingLifecycleCases.java:67–79,177–196`）。`Phase2Pr02CatalogCartSnapshotTest.java:79–99` 构造不同 ID，只断言进货车标题与状态。建议隔离 JDBC 夹具改标题、库存、清仓到期日，断言仅所有引用挂牌的投影变化，正反关键字及公开详情一致，并复核更新回滚；本次内存 SQL 对照已复核末节所述漏更新；生产是否存在异形 ID 未知。 |
| ST-02 高，迁移校验缺口 | 同一类型与 ID 的有效载荷，外层 merchant/state/version 或 schema 标签与内容不一致，仍可满足 V1 约束。按外列筛选会漏行或返回错误范围的候选，CAS 也可能与解码版本不一致。是否对外暴露还取决于各入口二次授权。 | `JdbcRepository.save:29–50` 正常写成对更新；`JdbcQueries.selectById/query:22–35,80–115`、`JdbcSnapshotMapper.decodeAndCheckId:27–31` 只比内外 ID。现有 `JdbcSnapshotMapperTest.java:11–26` 断言轮换保留原文及错 ID 失败。迁移须分别核对外列和解码访问器，按来源版本拒绝未知结构；没有观测到真实错行。 |
| ST-03 高，历史事实不可逆丢失 | 旧业务写者改一条无争议订单行，整单重编码可清空另一行待归属；旧票据写者重开蓝票可抹去上轮已核实红额。相同载荷标签、相同 AAD 和能读旧行都不能检测此类丢失。 | `fulfillment-writer-cutover.md:3–11` 与 `invoice-red-amount-verification.md:7–19`；`InvoiceRoundHistoryTest.java:20–43` 断言只读文件字节不动，写后格式大于 3 且重启记录相等。回切前应验证旧写会话已失效、订单其他行冻结数和红额均完整。 |

## 物理模型、访问键与机密边界

| 权威对象 | 物理键、更新与读取 | 边界、反例或缺口 |
|---|---|---|
| `aggregate_snapshot` | V1 第 3–17 行。PK (aggregate_type,aggregate_id)，类型与 ID 为 ascii_bin。三个二级索引均为 (type, owner/merchant/state, id)。version 非负，payload 为 utf8mb4_bin LONGTEXT，要求 JSON_VALID。V3 第 10–16 行给旧行 payload_schema_version=1，新写 2。V4 第 10–16、26–29、42–45、58–61、74–77 行加 updated_at_ms 默认 0；四个索引分别为 (type[,owner/merchant/state],updated_at_ms DESC,id ASC)。 | 不是事件历史表。每次保存写整个当前快照，版本可以跨步增加。DDL 没有业务外键、金额/数量守恒、行级租户策略或 JSON 内外相等约束。三个范围列均是调用方访问器的明文副本；仅对实际绑定的过滤项有意义。 |
| `unique_claim` | V1 第 18–23 行，PK (claim_namespace ascii_bin, claim_key utf8mb4_bin)，owner_id ascii_bin。认领既是唯一性事实也是应用索引。`JdbcRepository.claim/releaseClaim:56–89` 同主重复接受，异主冲突，按旧主条件释放。 | owner 的语义随命名空间变化，不能统一建用户 FK。例：`IdentityCases.java:61,124,225–227` 登录名是规范化文本、OpenID 用摘要；`InvoiceDocumentBindings.java:15–47` 票号原值、版本归属、文件/内容归属及歧义哨兵；`JobScan.java:16,47–54` 保存扫描游标。均独立于敏感载荷加密。 |
| `catalog_projection` | V2 第 3–20 行。PK listing_id；三个键顺序为 (listing_state,merchant_state,scene,category,listing_id)、(merchant_id,listing_state,scene,listing_id)、(merchant_id,spu_id,listing_state,listing_id)。其余列 sku_code、sale_mode、price_cents、available_qty、expires_at_ms、title。公开读先筛挂牌、商家、到期、可选关键词，再按 ID 读取权威内容。 | 业务字段明文；价格是整批/按件标价或首档价，不是成交额。目录初建从五种聚合组装，库存和商家状态后续由专门写路径更新；upsert 重复键分支有意不覆盖这两列（`CatalogProjectionDao.java:79–86`）。重放 Listing 保存不能修复这两列。SPU 用 utf8mb4_bin，SKU 和标题用 unicode_ci。 |
| `market_schema_history` 与 `flyway_schema_history` | 前者 V1 第 24–31 行，后续迁移追加版本；后者是 Flyway 执行历史。接管时 `MarketFlywayMigrator.migrate:73–95`、旧库检查 101–185 按证据选择基线。 | 不能用 MAX(version) 单独判定列顺序、索引结构与历史数据正确。接管检查主键顺序，普通索引主要查名字；独立比对列类型、默认、排序规则、键成员顺序与方向。 |
| 附件字节 | `EvidenceCases.upload/readBlob:22,246–247`，`LocalBlobStore.java:153–185` 先持久化文件，`Records.Evidence:38` 只持类型、长度、摘要、用途、归属及定位。 | 私有字节不在 SQL 信封内。中断可能留下无引用文件或 .part；恢复必须把 DB 引用与离线文件逐个核长度、SHA-256，区分未引用和临时文件（`RestoreIntegrityVerifier.verify:89–148`）。 |

`JdbcQueries.java:19–115,118–199,206–255,258–267` 分别支持按类型+ID、批读、按 ID 游标、按更新时间复合游标、公开目录搜索、认领反查。更新时间来自 `JdbcRepository.nextUpdatedAtMillis:18–20` 的进程内递增时钟；历史 0 按 ID 排。它不代表渠道发生时间，也不能作为多写者全局提交水位。对行内嵌套、资金发生时间、orderId、supplierId 等，通用查询没有任意属性索引；FulfillmentDispatch 特意把 supplierId 放入 owner_id。

`AggregateEnvelopeCipher.SENSITIVE_TYPES:51–72` 决定整载荷策略，`JdbcSnapshotMapper.encode:33–36` 序列化后选择加密；AES-256-GCM 绑定 UTF-8 的 typeCode + 冒号 + ID（`encryptParts/decryptEnvelopeMap/aadBytes:397–410,469–503,584–586`）。旧明文读取受显式开关约束（420–442）；轮换用原始解密 JSON 重新封装、校验内外 ID，在版本条件下替换 payload（`JdbcKeyRotation.java:81–89,117–143`）。这不加密主键、范围列、时间、版本、claim、目录列或文件路径。清仓/批发报价快照含供应成本但不在信封名单，Session 保存令牌摘要，Evidence 元数据也未封装。账本“敏感内容”描述信息性质，不把明文等同于可公开。备份有独立的加密边界，不能以备份已加密推断活动库或附件已加密。

### 同一张认领表内的不同事实

| 类别 | 写入位置与取值边界 | 回填时必须保留 |
|---|---|---|
| 主体与经营范围 | IdentityCases.java:61,93,124,225–227；AuthorizationCases.java:58；MerchantOnboardingCases.java:52,94 | login、wechatOpenId、roleCode、merchantOwner、merchantPayee 的键规范与对应主体不同。删除账号的条件释放不能连带释放他主认领。 |
| 实物与成交 | ListingLifecycleCases.java:66–72,177–182 对 physicalAsset/merchantSku 在商家内 trim、转大写后取摘要；CheckoutCases.java:284,322 与 SupplierDispatchSettlement.java:33 | checkoutQuote、quotationUse 保证一次使用，orderSupplierDispatch 关联订单与供应商。SQL 二进制排序和业务归一化互不替代。 |
| 资金 | PaymentCases.java:68,335–339；WechatPaymentCases.java:289,371；AfterSalesCases.java:405–410 | wxPayment/wxRefund 认领渠道请求，paymentProvider/refundProvider 认领真实流水；保留渠道、收款主体及按渠道规范化的外部引用，不能仅按订单号合并。 |
| 历史实物、售后与票据 | InventoryCases.java:67–68,174–205,271–291；FulfillmentCases.java:379–380；InvoiceDocumentBindings.java:15–47 | 核验单位、实物身份、批次收据、历史退款单据/运单、发票号及附件内容各自去重。账面单位不能代替实物身份；旧蓝/红号命名空间仍参与冲突检测。 |
| 任务进度 | JobScan.java:16,47–54 | 游标可释放/前移，有条件重领；它与永久资金认领采用不同的恢复、保留规则。 |

## 37 个持久化类型

逐项核对 `AggregateTypes.ALL:35–45`、领域 `@AggregateCode` 和实现 `Aggregate` 的 record。范围列依次是 **owner_id / merchant_id / aggregate_state**；∅ 表示写入空字符串。各行权威存储均为上表快照 PK 中该类型的一行，附件另有字节权威。查询列给出实际消费者的一处定位，通用仓储能力见上节。写入和增长按业务触发定性列出，没有估算 QPS、基数或保留天数。

保留栏是依赖条件。**主体**跟随主体与引用生命周期，**短效**有有效期或被替换的意图，**交易关联**须覆盖履约、争议、历史还原，**证据链**须覆盖审计、票据、下载和幂等重放，**投递**须覆盖未决、补偿、去重。所查持久化接口无通用聚合物理删除或按类型 TTL。失效、逻辑删除和物理清理分别验收。具体时长及归档许可需业务确认。

| 类型与声明 | 职责及关联 | 读入口示例 | 明文范围列（属主 / 商家 / 状态） | 写入触发与增长 | 保留依赖 | 载荷与敏感内容 |
|---|---|---|---|---|---|---|
| **UserAccount** · UserAccount.java:9 | 账号、登录与微信身份，旧 platformRoles 只作兼容 | query · AuthorizationCases.java:219 | id / ∅ / 启用→ACTIVE，否则 DISABLED | 注册一行，禁用、脱敏、变更角色时改 | 主体 | 信封 · 身份及鉴权 |
| **Session** · Session.java:7 | 会话摘要定位主体，expiresAt 与 revoked 判有效 | query · IdentityCases.java:423 | ownerId / ∅ / ∅ | 每次签发新增，撤销改原行 | 短效 | 明文 JSON · 会话摘要及主体关联 |
| **RoleDefinition** · RoleDefinition.java:12 | 作用域角色和权限集合，供绑定引用 | query · AuthorizationCases.java:45 | ∅ / 商家域→scopeId，否则 ∅ / 启用→ACTIVE，否则 DISABLED | 每作用域角色新增，授权配置变更时改 | 主体 | 明文 JSON · 授权目录 |
| **RoleBinding** · RoleBinding.java:11 | 用户和角色的作用域绑定 | query · AccessPolicy.java:251 | ownerId / 商家域→scopeId，否则 ∅ / 启用→ACTIVE，否则 DISABLED | 每绑定新增或变更，启停改原行 | 主体 | 明文 JSON · 授权关系 |
| **PermissionRevision** · PermissionRevision.java:12 | 作用域授权修订号，关联授权缓存失效 | findForUpdate · AccessPolicy.java:152 | ∅ / 商家域→scopeId，否则 ∅ / ∅ | 权限变更集中更新同一作用域行 | 主体 | 明文 JSON · 授权版本 |
| **Merchant** · Merchant.java:15 | 经营主体、所有人、成员、资质、收款引用与类目 | query · AccessPolicy.java:166 | ownerId / id / state | 每商家一行，审核、冻结、成员调整时改 | 主体 | 信封 · 资质及收款 |
| **Storefront** · Storefront.java:14 | 店铺展示、联系方式、自提地址，关联商家 | findAll · ResourceQueryService.java:360 | ownerId / merchantId / ∅ | 按经营主体维护，资料变更时改 | 主体 | 信封 · 联系人 |
| **PickupPoint** · PickupPoint.java:15 | 商家自提点及营业信息，成交时复制交付信息 | query · CatalogQueryService.java:553 | ∅ / merchantId / 启用→ACTIVE，否则 DISABLED | 每点新增，改址、启停时改 | 主体 | 信封 · 地址电话 |
| **Supplier** · Supplier.java:14 | 商家代发合作方、成员与接口密钥摘要 | query · AccessPolicy.java:187 | ∅ / merchantId / state | 每合作方新增，绑定、轮换、启停时改 | 主体 | 信封 · 接口认证及联系人 |
| **Category** · Category.java:12 | 类目层级、场景与启用范围 | query · CatalogQueryService.java:47 | ∅ / ∅ / 启用→ACTIVE，否则 DISABLED | 随类目增改，无订单级增量 | 主体 | 明文 JSON · 目录配置 |
| **ClearanceLot** · ClearanceLot.java:13 | 清仓组成、披露、销售单位及货源，供挂牌引用 | findAll · ResourceQueryService.java:355 | ∅ / merchantId / ∅ | 每批次新增，修订重审改载荷 | 交易关联 | 明文 JSON · 资产标识、披露与供应成本 |
| **Listing** · Listing.java:9 | 销售挂牌，绑定 targetId、stockId 与审核内容版本 | findAll · CatalogQueryService.java:186 | ∅ / merchantId / state | 每挂牌新增，审核、修订、暂停时改 | 交易关联 | 明文 JSON · 审核理由 |
| **WholesaleOffer** · WholesaleOffer.java:10 | SKU 的价格阶梯、单位、规格、混批及代发绑定 | findAll · CatalogQueryService.java:189 | ∅ / merchantId / ∅ | 每 SKU 新增，调价及修订时改 | 交易关联 | 明文 JSON · 供应成本与商业条件 |
| **MixedBatchPolicy** · MixedBatchPolicy.java:8 | 商家混批门槛、豁免及计量单位 | find · CartCases.java:230 | ∅ / merchantId / ∅ | 每组建档，策略调整改同一行 | 主体 | 明文 JSON · 交易政策 |
| **InventoryItem** · InventoryItem.java:9 | 库存余额、可用及冻结返架额度、实物盘点 | findAll · CatalogQueryService.java:190 | ∅ / merchantId / ∅ | 每库存建档；预占、支付、释放、盘点反复改 | 交易关联 | 明文 JSON · 资产余额及实物身份 |
| **StockReservation** · StockReservation.java:8 | 按订单锁定各库存数量及盘点候选身份 | getForUpdate · PaymentCases.java:121 | ownerId / merchantId / state | 每订单新增，付款、释放、延期时改 | 交易关联 | 明文 JSON · 库存及订单归属 |
| **Cart** · Cart.java:8 | 采购意图、选择与看到的版本，按买家聚合 | find · CatalogQueryService.java:338 | ownerId / ∅ / ∅ | 加减选品改同一行，行数随所选商品变化 | 短效 | 明文 JSON · 买家采购意图 |
| **Quotation** · Quotation.java:9 | 绑定买家、批次、报价版本和一次用单 | query · IdentityCases.java:310 | ownerId / merchantId / state | 每询议价新增，签发、使用、失效等变更 | 交易关联 | 信封 · 议价与留言 |
| **TradeOrder** · TradeOrder.java:13 | 合同、订单行、交付、收款主体及履约退款总账 | query · IdentityCases.java:273 | ownerId / merchantId / state | 每单新增，多包签收、退款、归属改整单 | 交易关联 | 信封 · 交付及结算快照 |
| **CheckoutQuote** · CheckoutQuote.java:12 | 短期预览、计价明细及依赖版本 | get · CheckoutCases.java:238 | ownerId / merchantId / ∅ | 每次成功的新预览新增，交付和行数决定体积 | 短效 | 信封 · 交付、成本及收款 |
| **PaymentOrder** · PaymentOrder.java:9 | 支付意图与渠道收款事实，关联销售单及退款 | query · ReconciliationCases.java:133 | ownerId / merchantId / state | 每支付指令建档，回调、核销、退款累计时改 | 交易关联 | 信封 · 支付及微信身份 |
| **PaymentVoucher** · PaymentVoucher.java:8 | 支付水单与附件引用，保存独立核验结论 | query · PaymentCases.java:134 | ownerId / merchantId / state | 每次凭证提交新增，核验或同单关闭时改 | 交易关联 | 信封 · 银行引用及附证 |
| **RefundOrder** · RefundOrder.java:9 | 退款意图、业务审核及真实渠道出金时间 | query · ReconciliationCases.java:219 | ownerId / merchantId / state | 每退款新增，授权、查单、确认或异常处置时改 | 交易关联 | 信封 · 资金与双人复核 |
| **Shipment** · Shipment.java:10 | 按包裹记录发运、签收、提货及分包退款 | query · AfterSalesCases.java:645 | ownerId / merchantId / state | 每包新增，纠单、交接、退款及签收时改 | 交易关联 | 信封 · 物流、自提核销 |
| **FulfillmentDispatch** · FulfillmentDispatch.java:17 | 订单按供应商派单，按订单行约束可发量 | query · SupplierReconciliationQueryService.java:75 | supplierId / merchantId / state | 每订单与供应商组合产生，分发与退款时改 | 交易关联 | 信封 · 收货人及代发成本 |
| **WechatShippingSync** · WechatShippingSync.java:15 | 每包裹的渠道报文状态、尝试、末包确认 | getForUpdate · WechatShippingSyncCases.java:158 | ∅ / merchantId / state | 随包裹新增，重试、更正和应答时改 | 投递 | 信封 · 微信及渠道流水 |
| **AfterSalesCase** · AfterSalesCase.java:10 | 案件审批、退货、退款目标、时间线和历史包裹归属 | query · AfterSalesCases.java:668 | ownerId / merchantId / state | 每案新增，决定、归属、清算反复改并累积轨迹 | 交易关联 | 信封 · 售后证据及运单 |
| **CommandReceipt** · Records.java:12 | 同主体、命令、键的请求指纹与当次结果副本 | find · CaseSupport.java:137 | ownerId / ∅ / ∅ | 成功命令新增；同键授权重放读原行 | 证据链 | 信封 · 可能含完整业务结果 |
| **AuditEntry** · Records.java:15 | 命令主体、目标类型/ID、请求键摘要与时间 | 列表视图 · ReadView.java:65 | ownerId / merchantId / ∅ | 随命令审计追加 | 证据链 | 明文 JSON · 行为及主体关联 |
| **OutboxEvent** · Records.java:18 | 事务事件、目标版本、投递状态与重试计划 | getForUpdate · ReliabilityJobs.java:44 | ∅ / merchantId / state | 事件追加，投递或退避改同一行 | 投递 | 明文 JSON · 主体与事件关联 |
| **InboxEntry** · Records.java:35 | 接收方消息、事件和目标引用 | find · ReliabilityJobs.java:58 | ownerId / merchantId / ∅ | 随消息分发和接收方增长 | 投递 | 明文 JSON · 接收方及目标 |
| **Evidence** · Records.java:38 | 附件元数据，按 storageKey 指向独立字节对象 | find · EvidenceCases.java:104 | ownerId / ∅ / ∅ | 每上传新增，文件大小与数据库行数分别增长 | 证据链 | 明文 JSON · 摘要、索引及私有附件 |
| **Appointment** · Records.java:41 | 看货意向与批次、买家和商家答复 | getForUpdate · AppointmentCases.java:115 | ownerId / merchantId / state | 每预约新增，答复时改 | 交易关联 | 信封 · 沟通内容 |
| **Reconciliation** · Records.java:56 | 账期、依据、差异与已比较笔数的结果 | scanAll · DashboardQueryService.java:119 | ownerId / merchantId / status | 每新键生成报告，差异列表决定体积 | 证据链 | 信封 · 收款与对账差异 |
| **ReviewRecord** · Records.java:111 | 针对主体或商品版本的审核及当时内容副本 | query · InventoryCases.java:223 | ownerId / merchantId / decision | 按审核/处置追加，内容长度随审查对象变化 | 证据链 | 信封 · 审核原像 |
| **InvoiceProfile** · InvoiceProfile.java:12 | 买家发票抬头模板，开票时复制资料 | query · IdentityCases.java:393 | ownerId / ∅ / state | 保存或逻辑删除改模板 | 主体 | 信封 · 税号及开户资料 |
| **InvoiceRequest** · InvoiceRequest.java:18 | 按订单维护开票申请、多轮蓝红交付与核实 | query · IdentityCases.java:300 | ownerId / merchantId / state | 每订单建档，多轮重开在同一载荷累计历史 | 交易关联 | 信封 · 税务及银行资料 |

## 父聚合内的事实与定位

从上述 record 的持久化组件递归展开，共 19 种可达的内嵌 record。Map、List、Set、序列化在字符串内的快照也会落入父载荷；临时计算对象（例如 Shipment.Receipt、RefundBudget.Reserved）不另计为存储类型。清单中的类型保持源码名称。

| 内嵌事实与源码 | 所属根 | 组件（声明次序） | 校对要点 |
|---|---|---|---|
| **AssetLine** · ClearanceLot.java:19 | ClearanceLot | `String assetRef, String name, int quantity, String unit` | 一批多条实物清单；整批的出售单位为一整批，资产件数不能直接求和作为可售单位。 |
| **Disclosure** · Disclosure.java:6 | ClearanceLot | `String condition, String defects, Integer manufactureYear, String publicLocation, List<String> images, String handoverTerms, String afterSalesTerms, String policyVersion, String ownershipDeclaration` | 成色、缺陷、公开位置、交付与售后条款以及政策版号；成交时留存披露原像。 |
| **Tier** · WholesaleOffer.java:16 | WholesaleOffer | `int threshold, long unitPriceCents` | 按门槛和分价组成有序阶梯；保留次序及阈值，首档价只供目录。 |
| **LegacyStocktake** · InventoryItem.java:53 | InventoryItem | `boolean shortage, int releaseLimit, int orderUnitsRemaining, Set<String> pendingOrders, CountedUnits units` | 短缺、释放上界、未清订单及盘点集合，缺少可证身份时可能需要复盘。 |
| **CountedUnits** · InventoryItem.java:13 | InventoryItem | `int missingBooked, int freshIntakeLimit, Set<String> unverified, Set<String> eligible, Set<String> verified, Set<String> presentVerified, StocktakeIdentities identities` | 缺账量、可入账上界、未核/可核/已核/仍在场的身份集合及身份账，集合不可按个数合并。 |
| **StocktakeIdentities** · StocktakeIdentities.java:8 | InventoryItem | `Set<String> shelf, List<Balance> balances, int anonymousReserved, boolean conditionReviewPending, int initialBooked, int originalLimit, Set<String> originals, Set<String> historicalIntakes, Set<String> bookedReturns, Map<String, Set<String>> distinctReturns, Map<String, String> returnedAs` | 区分货架、匿名预占、原始实物、历史入库和退货来源，并保留 returnedAs 映射。 |
| **Balance** · StocktakeIdentities.java:12 | InventoryItem | `Set<String> identities, int remaining` | 每组候选身份及余量；交集身份不能重复入账。 |
| **Item** · Cart.java:9 | Cart | `String listingId, String merchantId, int quantity, long seenVersion, Boolean selected` | 采购车买家的选中、数量、看到的版本；旧 offerId 改名，缺 selected 默认真。 |
| **OrderLine** · OrderLine.java:6 | TradeOrder、CheckoutQuote | `String lineId, String listingId, String stockId, long contentVersion, String title, int quantity, long goodsCents, String priceBasis, String disclosureSnapshot, String quotationId, FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents` | 行身份在父单或父预览内有效。保留 lineId、挂牌/库存独立引用、内容版、数量、成交分额、议价、履约方式及可空成本。披露是成交当时的字符串快照。 |
| **Delivery** · Delivery.java:8 | TradeOrder、CheckoutQuote | `DeliveryMethod method, String receiver, String phone, String address, String pickupPointId, String pickupPointName, String pickupPointPhone, String pickupPointHours` | 提交时的交付方式、收件与自提点联系方式等；改门店资料后历史仍读父单快照。 |
| **RefundBudget** · RefundBudget.java:7 | TradeOrder、AfterSalesCase | `Map<String, Integer> heldQty, Map<String, Integer> paidQty, Map<String, Long> heldCents, Map<String, Long> paidCents, long freightHeld, long freightPaid, Map<String, Integer> unshippedRefundedQty, Map<String, Integer> inTransitRefundedQty, Map<String, Map<String, PendingLine>> pendingAttribution` | 同一订单行区分占用/已付金额和数量、运费、未发/在途退款、待归属；与支付累计及案件分摊分别核对。 |
| **PendingLine** · RefundBudget.java:14 | TradeOrder、AfterSalesCase | `int quantity, Map<String, Integer> sources` | 按案件、订单行保留未定量与可能来源容量；不得把每个候选包裹都记成已退款。 |
| **LinePricing** · LinePricing.java:4 | CheckoutQuote | `String lineId, String listingId, String scene, String ruleCode, int quantity, int minOrderQty, int purchaseStep, int matchedTierThreshold, long unitPriceCents, long goodsCents, String mixedGroupId, boolean waiveSkuMinimum, String explanation` | 预览的服务端计价解释：阶梯、门槛、混批豁免、行金额。TradeOrder 没有独立 pricingBreakdown 字段。 |
| **DispatchLine** · FulfillmentDispatch.java:37 | FulfillmentDispatch | `String lineId, String listingId, String title, String supplierSkuCode, int quantity, Long supplierCostCents` | 代发方收到订单行子集与当时 SKU/成本，按父派单和 lineId 核数量，不从现 SKU 回查成本。 |
| **ParcelRefundFact** · AfterSalesCase.java:18 | AfterSalesCase | `Instant occurredAt, Map<String, Integer> inTransit, Map<String, Set<String>> outstandingByLine, Set<String> unordered, Map<String, Map<String, Integer>> bookedByParcel` | 按当时在途量、候选包、无顺序集合及已分包记账量核对，允许后续有证归属。 |
| **RefundTarget** · AfterSalesCase.java:60 | AfterSalesCase | `Map<String, Integer> unshipped, Map<String, Integer> postReceipt, Map<String, Integer> inTransit, Map<String, String> shipmentByLine` | 申请时分别指定未发、已收、在途及行对应包；历史缺目标与显式零量不同。 |
| **TimelineEntry** · AfterSalesCase.java:78 | AfterSalesCase | `Instant occurredAt, String actorId, String actorRole, String action, String targetState, String note` | 案件每步时间、操作者、角色、动作、目标状态和说明；相同时间保留原顺序。 |
| **Allocation** · RefundBudget.java:45 | AfterSalesCase | `Map<String, Integer> quantities, Map<String, Long> cents, long freightCents` | 本案按行数量与分额及运费；部分退款末笔尾差须回归到订单总额。 |
| **TaxInvoiceDocument** · TaxInvoiceDocument.java:8 | InvoiceRequest | `String number, String blueInvoiceNo, String evidenceId, Long amountCents, String registeredBy, Instant registeredAt, String verifiedBy, Instant verifiedAt` | 按原蓝号区分历轮蓝/红文档；金额可空，登记人与核实人/时刻分开，证据可选。 |

此外，Merchant.members、WholesaleOffer.specs/images、StockReservation.quantities/stocktakeCandidates、CheckoutQuote.boundVersions、TradeOrder.shipped/received、Shipment.quantities/received/inTransitRefunded/refundCasesBeforeDispatch、FulfillmentDispatch.shipped/refunded、AfterSalesCase.reviewedParcels/settledUnshippedByLine、Reconciliation.mismatches、OutboxEvent.payload 等全部属于各自父行。ReviewRecord.snapshotJson 保存送审时的原像，CommandReceipt.resultJson 保存当次返回值。两者都有独立历史语义，不能替换成面向当前聚合的引用。OrderLine.disclosureSnapshot 含历史商品内容；对外映射按允许字段投影（HistoricalSnapshot.java:80–107,135 起）。

## 历史解码与四套版本语义

1. **持久化身份。** `Aggregate.typeCode:4–8` 来自显式注解，`AggregateTypes.name/type:47–56` 限定注册表。类型码同时用于键、AAD、回执 resultType、审核/事件引用。单改 Java 包名可以保留身份。`AggregateCodeCompatibilityTest.java:95–108,112–122` 验证历史映射、唯一往返、冻结旧加密回执的指纹和内含 Cart；`StableReceiptTypeTest.java:14–43` 验证审计、事件和回放。#78 探针规定两个实际版本互换读取（`verification/probes/README.md:3–16`），仅适用它验证的模型组合。
2. **行并发版本与载荷版本。** `JdbcRepository.save:29–50` 新建 expected=-1 要求 version=0，更新要求新版本大于 expected 并由 SQL 匹配旧版本；不要假定差值恒为一。`payload_schema_version` 是旧行 1/新写 2 的独立标签，不随每个业务字段变化。常规 JDBC 读只选 payload 和所需键，解码按目标类及字段形状执行，并没有依赖该 SQL 标签派发 upcaster。型别未知、标签超出已验证集合或解码成功但语义不明时单列盘点。
3. **结构兼容与语义兼容。** `RecordJsonCodec.decodeSnapshot/convertType:157,254–295` 对 record 应用 upcaster，快照可忽略不认识的成员，缺失的原始类型可填默认值，再执行 record 构造器。解码成功不能证明旧写者能保全新字段。以下规则均须分别覆盖“缺字段、显式 null、已知合法值、相冲突字段”：
   - `SnapshotUpcasters.defaults:32–39,140–156,170–188` 处理 Cart.Item.offerId → listingId（新旧并存取新名）、预览 fromCart=false，预览/订单缺 sellerType 为空串；公司仓无供应商时清理 SKU/成本残留。Merchant 缺 sellerType 的 selfOperated 推导只适用于该主体；不能用今天主体倒填旧订单。Listing 缺 stockId 时取 targetId（`Listing.java:11–15`）。
   - 同文件 40–63、111–119：历史不可补货库存的旧可返架额转冻结池；旧售后是否成为历史额度来源取决于原字段存在性和当时状态；退款分池 map 缺省为空，订单行旧成本为 null。读取历史库存回执有独立处理，保留操作当时结果；不得把“目前冻结”反写历史回执。`LegacyStockIdentityTest.java:189–203` 验证预占候选身份不可变、旧行缺省为空。
   - 同文件 64–103：旧退款申请人/结算信息缺省为空，成功退款缺渠道发生时间时以 confirmedAt 兜底，非成功不能造出成功时间；支付期限、预支付尝试及付款人字段、发货同步付款人另有缺省。旧对账 comparedPayments 可取 comparedRows，comparedRefunds 缺省 0，状态从差异列表推导。此类回退必须标记来源，不能当渠道原生证据。
   - `WechatShippingSync.java:34–61` 区分上次分包完结位可空、只待末包及变更运单；历史候选以状态、时间、尝试、上次回执联合识别。旧报文晚到、结果未知不能据数据库当前状态推断渠道已收。`wechat-shipping-acknowledgement.md:5–13`。
   - `InvoiceRequest.java:48–96,119–149,193–236`、`InvoiceDocumentBindings.java:93–152,155–194` 区分旧票据当前槽、本次登记、历史回执中可证的交付及已核实金额。缺红额要保留未知，补核沿原号码，新请求键按确认事实处理。记录轮次与文件/内容歧义，不能拿现有抬头、现价或当前净实收还原旧票额。
4. **DDL 版本和文件格式。** MySQL 用 V1–V4 与 Flyway 历史。文件库 `FileUnitOfWork.java:13–14,35–67,89–120,204–222` 用进程锁、整库快照，能读格式 1–4；旧行可缺 updatedAtMs，实质业务提交输出格式 4，等值交易直接返回。履约切换 ADR 第 11 行的“格式 3”是该轮历史节点，现行票据 ADR 第 15 行和源码对应 4。文件库可在打开阶段拒绝过新格式；MySQL 无等价的按业务字段隔离旧写者机制。内存库 `MemoryUnitOfWork.transact/readCatalog:33–45` 同步复制后提交，内存扫描/排序（71–77）和按对象构造目录不能证明 JDBC 键、排序规则、锁或索引效果。

## 设计与断言对照

以 `docs/02-四色建模与DDD确认-v1.1.md:128–146,201–215` 定位领域权威与原子事务，以 `docs/engineering/phase2-business-audit/track-counterexamples.md` 中的业务反例作输入，再核当前实现及测试断言。阶段二基线为先前提交的审计，行号、当时缺陷和公式都需要在本提交重核。SDD-015 第 21–50 行、SDD-016 第 7–32、54–60 行是 vNext 设计；OrderSubmission、独立结算及验收等拟议对象未列入本提交的 37 种。SDD-011、012 是消费端边界，展示/下载仍需按请求者身份裁剪。

| 设计与阶段二规则 | 反例、实现边界 | 已有断言（静态阅读）及迁移复核 |
|---|---|---|
| SDD-001、014 第 9–56 行；阶段二身份与授权 | 脱敏后仍可从回执获得历史结果、供应商看见他商订单成本；不能靠 SQL owner_id 一列实施所有授权。`UserAccount.java:7–10,45–49`，`CaseSupport.write/authorizedReplay:128–155,192–207` 在返回回执前按当前授权检查。 | `Phase2Pr01IdentityRbacConcurrencyTest.java:51–69,103–108,277–325` 涉及双人审批与解绑/注销；`PiiEncryptionAndBackupIT.java:222–228` 明确断言受限视图的供应成本为空、手机号脱敏。新投影按买家、商家、供应商、平台各走原查询入口复核。 |
| SDD-002 至 005 各文第 16 行起；阶段二反例 9、验证 1–10（track 第 147、224–359 行） | 资产按批、SKU 按阶梯；车是意图，预览有版本，订单行固化成交。仓配转换后旧代发字段、退回当前主数据补成本、把超限选中行截断均会改约定。`CheckoutCases.preview/place/validateBoundVersions:43,230,362`、`OrderLine.java:6–27`。 | `Phase2Pr02CatalogCartSnapshotTest.java:60–77,98–110,138–165,192–203` 断言达到混批门槛与实际豁免可不同、52 个选中不能提交、仓配切换清字段、旧 sellerType 为空。行数、顺序、版本及成交空值逐单比对。 |
| SDD-006 第 16 行起、009 第 39–52 行；阶段二库存守恒矩阵第 10–22、66–108 行 | 通常可售=在库−预占；当前 `InventoryItem.available:134–137` 在待复核或需重盘时为 0；`recordRefundAllowance/adjust:169–205` 限制普通/冻结额度。清仓退款完成不等于实物已返架；原实物、另单退货和新入库不可混同。 | `LegacyCatalogAvailabilityTest.java:37–60,71–81` 展示 PAUSED/0 与复盘后恢复；`LegacyStockIdentityTest.java:132–154` 断言 settledUnshippedByLine、两个额度池和付款状态；`Phase2Pr04FulfillmentAfterSalesTest.java:162,185–187` 已收仅退款没有可返架额，核实退货后返架须暂停挂牌。 |
| SDD-007 第 16 行起；track 第 452–583 行 | 水单上传不能到账；迟到款与退款 UNKNOWN、异常线下解决需独立保留。按原支付渠道汇总改走银行的退款会错期/错渠道。`RefundOrder.java:13–33,48–50`，`ReconciliationCases.java:197–234,307`。 | `Phase2Pr03PaymentFundsConservationTest.java:244–257,354–367,382–398,461–499` 断言同笔异常结算微信退款计 0、银行计 1，未知时按原号查询，迟到款释放预占。资金汇总按商家、收款主体、有效渠道和发生时间比到分，另核原支付和异常撤销关系。 |
| SDD-008、009；track 第 613–710、719–739 行 | 两包一行，退款待归属时不能任意分到先到的包；自提可先交不争议数量；渠道物流成功与买家业务签收是不同事实。`TradeOrder.java:18–40,92–106,116–149`，`AfterSalesCase.java:18–42,60–80,215–233`。 | `PartialPickupHandoverTest.java:135–153,180–202` 明确断言同一包暂收 1/2、预算不变、同键重放不增事件；`Phase2Pr04FulfillmentAfterSalesTest.java:387–397,413–415` 验证更正后上报一次及退未发后末包位；要校到每行、每包和案件候选余额。 |
| SDD-010 第 16–25、42 行起；track 第 757–924 行；票据 ADR 第 5–15 行 | 跨期冲正不能改变已关闭日的账期归属。报告运行先在 `ReconciliationCases.reconcile:33–69` 的 readOnly 事务计算，再在写事务落报告；`CatalogUnitOfWork.readOnly:10–13` 委派 JDBC 只读 RR（`JdbcUnitOfWork.readCatalog:99–107`）。报告 createdAt 不是第一笔读取时刻。红票缺额时重开会丢实据。 | `PeriodReconciliationTest.java:22–37` 断言次日冲正后前期差异相同、退款计 0；`InvoiceRoundHistoryTest.java:104–132` 断言缺额待核、旧键仍返回当次状态、两轮共四个不同文件均可读。账期 [start,end)，票面金额、证据归属与权限须分别比较；这些断言没有测并发大账期吞吐。 |
| SDD-010、013 第 25–43、62 行起；DDD 第 205–211 行 | 动态读投影不能替代命令认领；提交报错重试不应产生第二笔钱、第二次投递意图或覆盖原回执。业务时间、回执、审计、Outbox 和文件字节分别有权威。`CaseSupport.executeAndRecord/emit:182–189,209–213`。 | `StableReceiptTypeTest.java:27–43` 同时核目标类型和重放结果；`PiiEncryptionAndBackupIT.java:288–303,334–336,366–378` 核明文标记缺失、密文移至另一主键后解密失败、旧明文拒读；`RestoreIntegrityVerifier.java:89–124` 核所有注册类型可解并逐文件验摘要。恢复计数相同仍不足以证明投影、认领或红票归属正确。 |

## 拟议 ADR · 交易写模型与业务读投影

**状态为待裁决。** 建议沿用 A 作为命令写入基础，按 B 验证有明确读取口径的单个投影。C 留给能指出具体数据库不变量、且 A/B 无法同时满足一致性或运营要求的领域。这项建议的依据是现有事务和可恢复性；性能结论由负责人独立实测后补入。

| 路线 | 适用范围与可验证收益 | 迁移、故障与长期成本 | 采纳条件 |
|---|---|---|---|
| A 保留统一快照并优化 | 方位明确的单聚合读写、授权、报价、合同、幂等回执仍可按类型和键读取；可选择调整查询形状、批读、索引及生命周期。 | 兼容与回切面最小；同一大订单改一次签收，也须序列化整单、可能再加密并写 LONGTEXT；记录副本及索引随命令增长。跨单筛选需解码或另建读取结构，数据库无法直接约束行内量。 | 由负责人对主路径、最大合规订单/长历史、热点库存和全量翻页测读写分位、扫描行、解码数、锁等待与字节。未发现明确瓶颈时保留。 |
| B 快照写模型 + 结构化业务读投影 | 已有目录样例。候选一：按 (merchant_id, 有效渠道, 收款主体受控标识, 资金发生时刻, 事实类型, 源 ID) 查询对账事实；候选二：按 (merchant_id, order_id, line_id) 查已授权订单行摘要，保留原顺序、源 version 与映射版。 | 需要投影字段白名单、更新所有来源事件、索引维护、影子比读、差异修复和重建责任。退款与订单存在多来源依赖，独立版本不能简单比较大小；不能把确认时刻、UNKNOWN、实际出金混成一个“成功”列。 | 优先验证一个投影。对账期内幂等、权限、明细与差异完全等价后，再依据负责人提供的端到端读收益、写放大、构建成本决定。要求即时可见的场景用同库事务；若另议异步，须先定义允许滞后、补偿及回退。 |
| C 按域选择性改为关系型权威表 | 若必须由数据库直接保证唯一子实体、数值约束或独立生命周期，可先评估单一有界上下文，例如库存余额+预占明细，或新建独立的票据文档事实。 | 要重建命令锁序、CAS、租户边界、回执、历史空值、加密及恢复。拆订单行须以 (order_id,line_id) 唯一，包裹累计与退款预算仍需同一事务，不能拆成多次独立提交。读写双权威会使支付或库存被重复确认。 | 先写出新增权威、PK/唯一性、数值 CHECK、跨表约束执行点和单写切换协议，在隔离副本通过抢占/回滚/恢复试验；再比较 A/B/C 的实测。没有凭据支持全域迁表。 |

**投影字段处置。** 订单行可投影父单 ID、lineId、listingId、stockId、商家、订单内序号和授权后的整分/整数汇总。来源订单、预览的同名行属于不同命名空间。保留成交 title、quantity、goodsCents、priceBasis、disclosureSnapshot、contentVersion、quotationId、履约与当时可空成本的原像。交付地址、凭证号、付款人 OpenID、银行税务资料、回执 resultJson、审核 snapshotJson、售后说明和票据下载定位应留在原有受保护边界。需要查询的收款人或票号可单独设计受限匹配标识，验证规范化、权限、键轮换及唯一冲突处理；不得直接把敏感 JSON 抄到明文分析表。订单行副本禁止用现行价格、成本或店铺联系方式重算。对账用 long/SQL BIGINT 整分并区分空值，数量用有界整数，`Checks.qty/amount/addAmount/multiplyAmount:11–35` 限量、限额并检查溢出。JVM Instant 为文本编码（`RecordJsonCodec.java:52,247–249`），候选时间列须对毫秒以外精度、UTC 归一化和窗口端点做往返测试；不能用 SQL 浮点钱或服务器本地日期替代。

**增长与取证分工。** 高扇出点包括商家状态更新批量遍历挂牌（`CatalogProjectionDao.updateMerchantState:17–38`）、命令同时写完整结果回执、审核复制当时内容、订单每次履约重写带披露/退款预算的全单、售后时间线与票据轮次累积、首次旧票附件认领扫描票据与回执（`InvoiceDocumentBindings.bind/visitLegacyDocuments:27–38,170–203`）。这是可定位的工作量来源。请将每种方案的测试数据规模、单户集中度、每单行/包裹/退款/票据轮数、冷热分布、索引定义及环境与性能记录关联；报告此处没有 EXPLAIN、分位、阈值达标或经济性结论。

## 迁移设计草案与核对清单

仅为可能的后续变更设计。推荐先做可删除重建的读投影；若 C 被采纳，以下“写权威切换”必须单列验收。迁移作业只处理存量事实，不重放下单、付款、退款、审核、发货命令或外部调用。

1. **定义来源与预检。** 冻结映射版本、源提交和目标 DDL；按类型、schema 标签、信封/旧明文、密钥可用状态、空 ID/未知类型/无法解码、键宽与字符集等分桶。在授权的隔离副本或一致性快照上，流式解密并用当前 upcaster 读取。分别核 SQL 与载荷的 id/version/owner/merchant/state，不能以 JSON_VALID 或解密成功作替代。检查非对称挂牌关系、跨商家/缺失引用、重复行号、孤儿文件、历史未知量；将旧 login、旧票号命名空间、歧义哨兵和调度游标按其语义核对。只输出计数、错误类别、源版本和运行内受控关联标识。真实值、密文、快照正文及密钥均不进入审计报告。
2. **建表与可恢复 DDL。** 新增独立带版本的影子表/索引，保留主键/字符集/排序规则；依赖明确时才加外键，历史孤儿先分类。对空库、旧 V1/V2/V3、当前 V4、半建列/半建索引、陌生库与同名错定义各做一次迁移预检。MySQL DDL 可部分生效；中断后先核实际结构和 Flyway 失败记录，再决定修复/重跑，不凭版本号盲目跳过。`FlywayMySqlIT.java:60–69,91–122,130–206` 已有冷启动、重复执行、旧版本接管、部分 V3 和拒绝异常库的断言；新增 V5 影子表及中途崩溃尚待专项试验。
3. **建立变更边界再分批回填。** 最简单的正确基线是在停写一致副本回填。在线方案先在同一业务事务记录来源变更或维护新投影，再从一致性基线按 (aggregate_type,aggregate_id) 主键顺序分批读取，持久化批次、末键、映射版、行数和错误桶。父订单一整组子行和进度在同一提交中替换；源拥有集合收缩时也删除旧子行。单源按源 version 与映射版防止旧批覆盖新写；同版内容不同即报错。多来源用各来源版本/依赖集合，或锁定父键后统一重算最新并核对；不能取来源版本最大值充当整行版本。物理删、撤销、引用改绑、业务失效都要有传播策略，删除保留墓碑或同事务删除与防复活条件。只有 updated_at_ms 的分页无法覆盖晚提交及多实例时钟回拨。
4. **业务等价校对。** 在同一源快照/变更水位做双向差集、基数和唯一性校验；校对规范化字段和来源元组，保留列表顺序、区分 null/缺省/0、逐项比较分与件。随机 IV 的信封不能直接比密文哈希。敏感资料只在受控内存中比值，对外报差异数；哈希作为辅助，不能取代逐项比对。对抗样本和断言如下。

   | 粒度 | 应成立的等式或拒绝条件 |
   |---|---|
   | 报价、订单、行 | 父单内行 ID 唯一，遍历每条的 listing/stock 与成交旧值；Σ行 goodsCents=订单 goodsCents，goods+freight=total。独立比对报价明细和 boundVersions；不能跨父对象用 lineId 去重。 |
   | 库存、预占、清仓实物 | 各 stock 逐一汇总活跃预占的 quantities 与 reserved 核对，另核历史盘点/待复核造成的受限可售及可释放额；onHand≥reserved≥0，普通与冻结额度之和≤sold。分 TAKE_ALL、PIECE、补货 SKU；历史实物的候选集合、来源认领、核验、返架不得重复消费。 |
   | 订单履约、退赔 | 每行 shipped+已确认未发退≤ordered，received+已确认在途退≤shipped，held+已退金额≤total；区分货后仅退款和实物退回。按单/行/包/案校数量、冻结与候选来源；部分自提、一包多行和多包一行须双向重组。 |
   | 支付、退款、对账 | 按商家/收款人/真实渠道/期间比支付与退款笔数、整分、渠道订单号的唯一归属、异常收款及冲正。UNKNOWN 不计已退款；待决预算不能释放；[start,end) 边界、次日补偿、未决例外与同键重跑沿用原事实。 |
   | 发票与证据 | 按订单、所属原蓝号、票号逐轮核文件身份、金额、登记与核实；缺史实保留 null，跨订单复用同一内容要保留歧义。按每条 Evidence 核大小、摘要、用途及原归属，私有下载授权用旧/新入口对照。 |
   | 投影、认领与运维事实 | 每条挂牌有一行，反向无孤儿；按真实 stockId/targetId 和 Merchant 独立重算 13 列。每个命名空间核 key→owner 与释放语义；重放既有回执时结果与指纹不变，审计/Outbox/业务写零增量。恢复 worker 前核未投递、已占用、未知渠道结果、重试窗口及游标。 |

5. **验收与切读。** 重跑同批两次、回填期间并发改父单、工作器提交前后中止、变更先于旧批提交、旧密钥或附件缺失，均不得制造重复/漏行或偷偷覆盖新事实。对未知存量逐类标记可解释的未知与会改变金额/授权/可售量的歧义；后者未解决时保持原读。切读之前要求同水位无未解释差异、计数与作用域一致，原命令事务注入失败后主表、claim、回执、审计、Outbox、同步投影一并回滚。影子查询只比对，不触发渠道或改变任务状态。性能由负责人单独验收。
6. **写权威切换与恢复。** 只切读时可切回原读，保留新旧水位及错误现场。若切 C 或发生不向后兼容的业务写入，先排空 Web/队列/定时器/补偿任务，分别撤旧账号及角色写权、清退池和在途连接，验证旧凭据重新连接也不能写；共享凭据须先分离。停写点加密备份 DB 与附件，在隔离库恢复并用独立凭据检查。切换后只允许一个逻辑权威写，旧库只读；优先向前修复。回到备份时点前，保全并逐笔核切换后渠道款项、发运、票据、认领、回执与文件，明确恢复点差异。不能将“代码可回滚”签为“真实交易已恢复”。

## 已复核与未验证的证据

本次执行同目录 `storage_check.py`，可用 `python -B storage_check.py` 复核。脚本核对固定 Git 对象中的注册表、37 个注解和 21 项加密名单，并在进程内 SQLite 对极小合成夹具执行从 DAO 原样提取的库存及 SKU UPDATE。异键各命中 0 行，同键对照命中 1 行，值按预期改变。该实验只复核等值关联，不覆盖目录整条入口、MySQL 方言/隔离级别、SQL 执行计划、网络或真实部署。现有 JUnit/IT 的引用表示“源码如此断言”，本次没有运行它们，也没有借用其他人的构建结果为结论背书。生产是否出现错列、异键、缺失票据或加密异常，以及归档周期与实际数据分布，均未验证。

## 附录 · 每个根的载荷字段

以下为字段名与 Java 类型，未包含任何实例值。索引访问器可能由计算产生，详见前表。

| 类型 | 载荷组件（声明次序） |
|---|---|
| UserAccount | `String id, long version, String login, String passwordHash, String openId, Set<String> platformRoles, boolean enabled` |
| Session | `String id, long version, String ownerId, Instant expiresAt, boolean revoked` |
| RoleDefinition | `String id, long version, String scopeType, String scopeId, String code, String name, Set<String> permissions, boolean enabled` |
| RoleBinding | `String id, long version, String ownerId, String scopeType, String scopeId, String roleId, boolean enabled` |
| PermissionRevision | `String id, long version, String scopeType, String scopeId, long revision, Instant updatedAt` |
| Merchant | `String id, long version, String ownerId, String legalName, String qualificationRef, Set<String> categories, Map<String, Set<String>> members, String state, String reason, String payeeRef, boolean selfOperated, SellerType sellerType` |
| Storefront | `String id, long version, String ownerId, String merchantId, String shopName, String logoRef, String intro, String servicePhone, String pickupAddress, Instant updatedAt` |
| PickupPoint | `String id, long version, String merchantId, String name, String address, String contactPhone, String businessHours, boolean enabled, Instant updatedAt` |
| Supplier | `String id, long version, String merchantId, String name, String contactName, String contactPhone, String state, Set<String> memberUserIds, String apiKeyHash, String apiKeyPrefix, String note` |
| Category | `String id, long version, String code, String name, String parentCode, Set<MarketScene> scenes, int sortOrder, boolean enabled` |
| ClearanceLot | `String id, long version, String merchantId, String title, String category, String saleMode, List<AssetLine> assets, long unitOrLotPriceCents, boolean negotiable, Disclosure disclosure, Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, Instant expiresAt, FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents` |
| Listing | `String id, long version, String merchantId, String scene, String targetId, long contentVersion, String state, String reviewReason, Instant publishedAt, String stockId` |
| WholesaleOffer | `String id, long version, String merchantId, String spuId, String skuCode, String title, String category, String unit, int minOrderQty, int purchaseStep, List<Tier> tiers, String mixedGroupId, Set<DeliveryMethod> deliveryMethods, long deliveryFeeCents, String description, List<String> images, Map<String, String> specs, FulfillmentMode fulfillmentMode, String supplierId, String supplierSkuCode, Long supplierCostCents` |
| MixedBatchPolicy | `String id, long version, String merchantId, String thresholdType, long minimum, boolean waiveSkuMinimum, String quantityUnit, boolean enabled` |
| InventoryItem | `String id, long version, String merchantId, int onHand, int reserved, int sold, boolean replenishable, int refundRestockQuota, int frozenLegacyRestockQuota, boolean legacySnapshot, LegacyStocktake legacyStocktake` |
| StockReservation | `String id, long version, String ownerId, String merchantId, Map<String, Integer> quantities, Instant expiresAt, String state, Map<String, Set<String>> stocktakeCandidates` |
| Cart | `String id, long version, String ownerId, List<Item> items` |
| Quotation | `String id, long version, String ownerId, String merchantId, String lotId, long lotVersion, String saleMode, int quantity, long goodsTotalCents, String message, String state, Instant expiresAt, String orderId` |
| TradeOrder | `String id, long version, String ownerId, String merchantId, String scene, List<OrderLine> lines, long goodsCents, long freightCents, long totalCents, Delivery delivery, String payeeRef, String state, String paymentState, Map<String, Integer> shipped, Map<String, Integer> received, RefundBudget refundBudget, Instant createdAt, Instant expiresAt, String sellerType` |
| CheckoutQuote | `String id, long version, String ownerId, String merchantId, String scene, List<OrderLine> lines, List<LinePricing> pricingBreakdown, Delivery delivery, long goodsCents, long freightCents, long totalCents, Map<String, Long> boundVersions, String payeeRef, Instant expiresAt, boolean fromCart, String sellerType` |
| PaymentOrder | `String id, long version, String ownerId, String merchantId, String orderId, String channel, String payeeRef, long amountCents, String state, String providerTradeNo, Instant paidAt, long refundedCents, Instant voucherDeadlineAt, Instant verificationDeadlineAt, Instant prepayRequestedAt, String payerOpenId` |
| PaymentVoucher | `String id, long version, String ownerId, String merchantId, String paymentId, List<String> evidenceIds, String payerNote, String state, String reviewedBy, String bankReference, Instant submittedAt` |
| RefundOrder | `String id, long version, String ownerId, String merchantId, String orderId, String paymentId, String afterSalesId, long amountCents, String state, String providerRefundNo, Instant confirmedAt, String requestedBy, String authorizedBy, Instant authorizedAt, Instant providerRefundedAt, String settlementChannel, String providerStatus` |
| Shipment | `String id, long version, String ownerId, String merchantId, String orderId, DeliveryMethod method, Map<String, Integer> quantities, Map<String, Integer> received, String carrier, String trackingNo, String pickupLocation, Instant pickupExpiresAt, String pickupHash, String state, FulfillmentMode fulfillmentMode, String supplierId, String dispatchId, String trackingSource, String carrierCode, String externalShipmentNo, Integer trackingCorrectionCount, String previousCarrier, String previousTrackingNo, Map<String, Integer> inTransitRefunded, Set<String> refundCasesBeforeDispatch` |
| FulfillmentDispatch | `String id, long version, String merchantId, String orderId, String supplierId, String scene, List<DispatchLine> lines, String receiver, String phone, String address, Map<String, Integer> shipped, String state, Instant createdAt, Map<String, Integer> refunded` |
| WechatShippingSync | `String id, long version, String buyerUserId, String merchantId, String orderId, String shipmentId, String paymentId, String transactionId, int logisticsType, String expressCompany, String trackingNo, String state, int attempts, String lastError, String providerTraceId, Instant nextAttemptAt, Instant syncedAt, Instant updatedAt, String payerOpenId, boolean reportedSplitDelivery, Boolean lastUploadAllDelivered, Boolean finalReportOnly` |
| AfterSalesCase | `String id, long version, String ownerId, String merchantId, String orderId, String type, RefundBudget.Allocation allocation, String reason, List<String> evidenceIds, String state, String decisionReason, String returnCarrier, String returnTracking, Instant createdAt, Instant reviewDeadline, List<TimelineEntry> timeline, RefundTarget refundTarget, boolean legacyRestockSource, ParcelRefundFact parcelRefundFact, Map<String, Map<String, Integer>> reviewedParcels, Map<String, Integer> settledUnshippedByLine` |
| CommandReceipt | `String id, long version, String ownerId, String command, String fingerprint, String resultType, String resultJson, Instant createdAt` |
| AuditEntry | `String id, long version, String ownerId, String merchantId, String command, String targetType, String targetId, String requestKey, Instant occurredAt` |
| OutboxEvent | `String id, long version, String merchantId, String eventType, String aggregateType, String aggregateId, long aggregateVersion, String actorId, Instant occurredAt, Map<String, String> payload, String state, int attempts, Instant nextAttemptAt` |
| InboxEntry | `String id, long version, String ownerId, String merchantId, String eventType, String targetId, Instant occurredAt` |
| Evidence | `String id, long version, String ownerId, String mediaType, String sha256, long sizeBytes, String storageKey, String purpose, Instant createdAt` |
| Appointment | `String id, long version, String ownerId, String merchantId, String lotId, Instant requestedAt, String message, String state, String reply` |
| Reconciliation | `String id, long version, String ownerId, String merchantId, Instant createdAt, String sourceReference, List<String> mismatches, int comparedRows, Instant periodStart, Instant periodEnd, String channel, String payeeRef, int comparedPayments, int comparedRefunds, String status` |
| ReviewRecord | `String id, long version, String ownerId, String merchantId, String targetType, String targetId, long targetVersion, String decision, String reason, String snapshotJson, Instant reviewedAt` |
| InvoiceProfile | `String id, long version, String ownerId, String invoiceType, String buyerKind, String title, String taxId, String email, String bankName, String bankAccount, String registerAddress, String registerPhone, String state, Instant updatedAt` |
| InvoiceRequest | `String id, long version, String ownerId, String merchantId, String orderId, long amountCents, String invoiceType, String buyerKind, String title, String taxId, String email, String bankName, String bankAccount, String registerAddress, String registerPhone, String state, String invoiceNo, String evidenceId, String issuedBy, Instant issuedAt, String rejectReason, String redFlushReason, String redFlushInvoiceNo, String redFlushEvidenceId, String redFlushedBy, Instant redFlushedAt, Instant createdAt, Instant updatedAt, List<TaxInvoiceDocument> history, boolean tracksDocumentsFromCreation` |

## 源码定位索引

路径相对于首页固定 worktree。正文用短文件名或类名加方法及行号。V1–V4 指 `db/migration/` 下相同版本的 SQL，SDD 编号指 `docs/sdd/`，领域决策文件位于 `docs/engineering/adr/`。

- `market-app/src/main/java/com/yifulu/market/app/spring/`　MarketFlywayMigrator（.java）。
- `market-app/src/test/java/com/yifulu/market/`　AggregateCodeCompatibilityTest、FlywayMySqlIT、PiiEncryptionAndBackupIT（.java）。
- `market-app/src/test/java/com/yifulu/market/infrastructure/persistence/`　JdbcSnapshotMapperTest（.java）。
- `market-app/src/test/java/com/yifulu/market/verification/`　InvoiceRoundHistoryTest、LegacyCatalogAvailabilityTest、LegacyStockIdentityTest、PartialPickupHandoverTest、PeriodReconciliationTest、Phase2Pr01IdentityRbacConcurrencyTest、Phase2Pr02CatalogCartSnapshotTest、Phase2Pr03PaymentFundsConservationTest、Phase2Pr04FulfillmentAfterSalesTest、StableReceiptTypeTest（.java）。
- `market-case/src/main/java/com/yifulu/market/cases/`　AccessPolicy、AfterSalesCases、AppointmentCases、AuthorizationCases、CartCases、CaseSupport、CatalogQueryService、CheckoutCases、DashboardQueryService、EvidenceCases、FulfillmentCases、IdentityCases、InventoryCases、InvoiceDocumentBindings、JobScan、ListingLifecycleCases、MerchantOnboardingCases、PaymentCases、ReadView、ReconciliationCases、ReliabilityJobs、ResourceQueryService、SupplierDispatchSettlement、SupplierReconciliationQueryService、WechatPaymentCases、WechatShippingSyncCases（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/aftersales/model/aggregate/`　AfterSalesCase（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/cart/model/aggregate/`　Cart（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/catalog/adapter/repository/`　CatalogUnitOfWork（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/catalog/model/aggregate/`　Category、ClearanceLot、Listing（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/catalog/model/valobj/`　Disclosure（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/fulfillment/model/aggregate/`　FulfillmentDispatch、Shipment、WechatShippingSync（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/identity/model/aggregate/`　PermissionRevision、RoleBinding、RoleDefinition、Session、UserAccount（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/inventory/model/aggregate/`　InventoryItem、StockReservation（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/inventory/model/valobj/`　StocktakeIdentities（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/invoice/model/aggregate/`　InvoiceProfile、InvoiceRequest（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/invoice/model/valobj/`　TaxInvoiceDocument（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/merchant/model/aggregate/`　Merchant、PickupPoint、Storefront、Supplier（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/operations/model/aggregate/`　Records（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/payment/model/aggregate/`　PaymentOrder、PaymentVoucher、RefundOrder（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/quotation/model/aggregate/`　Quotation（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/shared/`　Aggregate（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/trade/model/aggregate/`　CheckoutQuote、TradeOrder（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/trade/model/entity/`　OrderLine（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/trade/model/valobj/`　Delivery、LinePricing、RefundBudget（.java）。
- `market-domain/src/main/java/com/yifulu/market/domain/wholesale/model/aggregate/`　MixedBatchPolicy、WholesaleOffer（.java）。
- `market-infrastructure/src/main/java/com/yifulu/market/infrastructure/dao/`　CatalogProjectionDao（.java）。
- `market-infrastructure/src/main/java/com/yifulu/market/infrastructure/json/`　RecordJsonCodec、SnapshotUpcasters（.java）。
- `market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/`　AggregateTypes、FileUnitOfWork、JdbcCatalogProjection、JdbcKeyRotation、JdbcQueries、JdbcRepository、JdbcSnapshotMapper、JdbcUnitOfWork、MemoryUnitOfWork、RestoreIntegrityVerifier（.java）。
- `market-infrastructure/src/main/java/com/yifulu/market/infrastructure/security/`　AggregateEnvelopeCipher（.java）。
- `market-infrastructure/src/main/java/com/yifulu/market/infrastructure/storage/`　LocalBlobStore（.java）。
- `market-trigger/src/main/java/com/yifulu/market/trigger/`　HistoricalSnapshot（.java）。
- `market-types/src/main/java/com/yifulu/market/types/`　Checks（.java）。
