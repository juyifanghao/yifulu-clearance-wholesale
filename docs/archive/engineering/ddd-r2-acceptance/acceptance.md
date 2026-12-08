> **[历史快照 / 已归档]** 本文档为历史阶段记录，仅作审计追溯保留，不再作为当前开发与运行权威依据。当前权威文档索引见 [docs/README.md](../../../README.md)。

# e25b22d 验收记录与 PR-00 对照

本次固定在 `e25b22db841f3b9d7fcb2e2736f1b14893163ca0`（PR-06a，#72）。PR-00 审查的 `750b96789d1319a61baa021f16fcbdd98937d1b2` 有 139 个正式 Java 源文件。相同口径在本次为 155 个，仅计七模块的 `src/main/java/**/*.java`。下表使用 PR-00 实际审查与分批计划；产品 vNext 候选矩阵另有适用范围。[PR-00 原文与五份附件][pr00]

| 验收维度 | 观察结果 | 原件与适用范围 |
|---|---|---|
| 编码、静态契约 | 155 个 Java 文件，73 个写命令，28 种内部返回声明 | [源码、行数及 blob](sources.md)；[注册点、请求、Case 签名与返回类型](commands.md)。HTTP 专用入口另查。 |
| 本次七模块构建 | Maven 默认 verify 成功，Surefire 19 项，失败、错误、跳过均为 0 | 由固定提交导出的干净源码编译。模块顺序、插件阶段和各模块结果见[构建日志](../../../engineering/ddd-r2-acceptance/maven-verify.txt)。 |
| 本次离线及模拟渠道 | OfflineVerificationTest 等已执行，包含 T145、W035、W038、W040、W042、R408 | [记录 A](run-records.md)。内部场景属于同一个 JUnit 方法，未重复累计。 |
| 历史真实 MySQL | PR-00 原轮次 5/6，整体失败。PR-06a 工作树历史 6/6 Failsafe，含 Flyway、事务和备份验证 | [记录 C、D](run-records.md)。工作树提交 `2bd5d0e` 与本基线 tree 均为 `908114e2aa158b1c3e2f7908e37d5c0bb7206870`。日志本身未盖 HEAD 和 dirty 戳，本次未重跑该 profile。 |
| 历史真实浏览器 | Spring + MySQL + Chrome，原轮 B005 失败、8/9；PR-06a 工作树历史 B001–B009 为 9/9 | [记录 C、D、P](run-records.md)。P 是浏览器 JSON 汇总，C 才含 Maven 进程结论。 |
| 微信真机或真实资金 | 未核实 | 微信回调、补偿与时刻规则的模拟通过。有无真机记录、渠道实付／退款流水与对账签认均未知。 |
| CI 与本地合并历史 | 可由 Git 祖先关系核对 #65–#72 的交付，包含独立红冲修复 #67；逐提交 CI run ID、审查批准及重跑情况未核实 | 见下方分批表。本地 verify、历史 MySQL、工作流定义分别记录。 |
| 部署与业务签收 | 两项均未知 | 缺部署目标、制品摘要、部署记录与业务签收凭据。 |

模块源码数量为 types 4、api 9、domain 64、case 34、infrastructure 20、trigger 15、app 9。PR-00 在其审查对象上记录默认 Surefire 9/9；本次固定版的 19/19 单独记录。

## 第二轮已合入与集成实跑

以主线提交 `032a240c858437ce082af3ef8063c233d57c85ec` 为截止点，以下五个 squash 提交均在其第一父链上。可用 `git log --first-parent --oneline e25b22d..032a240` 复核。上方 155 个文件与 19 项 Surefire 的验收对象仍为 e25b22d。

| 已合入 main | 提交 | 对应修复与验收范围 |
|---|---|---|
| #73 | `4dcefc7` | B008 从页面进入卖家中心、定位商家导航和未保存提示，见发现 13。 |
| #83 | `4bf3100` | 隔离浏览器子进程与 Maven fork 的标准流，保留退出与超时诊断，见 E09。 |
| #74 | `7d7e66a` | 将文件发布移出可重试事务，最终事务校验回执与角色定义，见 E01–E03、F/G。 |
| #75 | `73bee45` | 私有证据文件完整发布及清理失败处理，见 E04–E05。 |
| #79 | `032a240` | 离线核对业务引用、归档成员与孤儿，保留旧档兼容和 dump footer 完整性检查，见 E06、E07、E10 和 H–N、Q。 |

| 本地集成运行 | Surefire | Failsafe IT | MySqlVerification 内部场景 | 真实环境及可核验范围 |
|---|---:|---:|---:|---|
| 恢复修复集成，记录 I | 31/31 | 16/16 | 21/21 | 两级 JUnit 均零失败、错误、跳过。含 EvidencePublicationIT 10 项、加密备份恢复和 Spring/MySQL 浏览器 IT。L314 指向 publication-check；核对时该树为 `2c363b7`，父提交为 `e0e0a16` 与 `758ba1e`。 |
| 核心改动集成，记录 R | 31/31 | 16/16 | 22/22 | 两级 JUnit 均零失败、错误、跳过。真实本机 MySQL 8.0 隔离库，新增供应商发货失败回滚与并发回调只记一次。L298 指向 core-check；核对时该树为 `d433300`。 |

两份日志均来自本地集成树，未记录运行时 HEAD 与工作区状态。MySqlVerification 的场景在单项 MySqlIT 内执行。上述结果覆盖隔离数据库、应用和浏览器测试；主线 `032a240` 的逐提交 CI、微信真机、真实渠道收退款、生产部署与业务签收仍需各自的记录。[日志 I、R 与行号](run-records.md)

## 模块依赖和实际调用

七模块的直接 Maven 项目依赖如下。reactor 还列一个父 POM。[七模块依赖树](../../../engineering/ddd-r2-acceptance/reactor-dependencies.txt)

~~~mermaid
graph LR
  app --> trigger
  app --> infrastructure
  trigger --> cases[case]
  trigger --> api
  infrastructure --> domain
  cases --> domain
  domain --> types
  api --> types
~~~

[领域字节码图](domain-graph.md) 列出 17 条跨子包有向边及各自的类对数量。与[PR-00 依赖表][olddeps]对照，trade 中的 CheckoutPricing 引用 catalog 和 wholesale。以下调用图按入口和事务画出关键路径，同一 Case 可多次读写，各箭头的源码锚点见图下表。

~~~mermaid
flowchart TD
  HTTP[MarketController] --> Router[ApiRouter]
  Router --> Registry[命令注册表]
  Registry --> Checkout[CheckoutCases]
  Registry --> Payment[PaymentCases]
  Registry --> After[AfterSalesCases]
  Router --> Wechat[WechatPaymentCases]
  Wechat --> Channel[WechatPayPort]
  Wechat --> Refund[applyRefundFact]
  After --> Refund
  Checkout --> Write[CaseSupport.write]
  Payment --> Write
  Write --> Tx[UnitOfWork.transact]
  Tx --> Guard[鉴权后查回执]
  Guard -->|命中| Decode[校验指纹和类型并解码]
  Guard -->|首次执行| Action[业务写入及适用的 Outbox]
  Action --> Receipt[同一事务保存回执与审计]
  Decode --> Project[ApiRouter 响应投影]
  Receipt -->|提交成功| Project
  Write -.业务异常后回读已提交回执.-> Decode
  Router --> Query[QueryFacade]
  Query --> Read[ResourceQueryService 只读事务]
  Read --> Policy[按主体和资源范围返回列表或详情]
~~~

| 场景 | 入口、事务边界与读回位置 |
|---|---|
| 买家预览和下单 | [MarketController L22](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-app/src/main/java/com/yifulu/market/app/spring/MarketController.java#L22) → [ApiRouter L613](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L613) → [CheckoutCases L27](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CheckoutCases.java#L27) / [CheckoutCases L207](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CheckoutCases.java#L207)。报价计算、落单复核与库存预留经当前事务的库存接口，见 [CheckoutCases L149](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CheckoutCases.java#L149)、[CheckoutCases L227](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CheckoutCases.java#L227)。成功与重放回到 [ApiRouter L615](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L615)。 |
| 银行与微信收款 | 银行确认在支付事务内创建履约派单并唯一认领，见 [PaymentCases L275](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L275)、[PaymentCases L335](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L335)。微信关单和未知状态补偿分别见 [WechatPaymentCases L169](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/WechatPaymentCases.java#L169)、[WechatPaymentCases L397](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/WechatPaymentCases.java#L397)；涉及渠道查询的路径须单独核验。 |
| 售后与退款 | 申请时 [RefundBudget L62](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-domain/src/main/java/com/yifulu/market/domain/trade/RefundBudget.java#L62) 保留金额 allocation，确认在 [AfterSalesCases L294](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L294) 消费已有分配，[AfterSalesCases L318](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L318) 计算可回补库存数量；微信事实也调用该入口，见 [WechatPaymentCases L366](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/WechatPaymentCases.java#L366)。事件写入位置见 [CaseSupport L155](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L155)，C/M009 覆盖数据库 Outbox/Inbox。 |
| 读模型 | [QueryFacade L70](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/QueryFacade.java#L70) / [QueryFacade L109](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/QueryFacade.java#L109) 委派给 [ResourceQueryService L42](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/ResourceQueryService.java#L42)，详情与列表各在只读事务内过滤，见 [ResourceQueryService L44](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/ResourceQueryService.java#L44)、[ResourceQueryService L107](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/ResourceQueryService.java#L107)。买家售后页另有嵌套交易投影 [ApiRouter L510](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L510)。 |

## PR-00 十三项发现逐项验收

原发现编号对应[审查对象和优先级][pr00]。A–R 均为[可核验的日志行与原件摘要](run-records.md)。表中“无专项”表示此处没有可逐项归因的执行证据；同一套件整体通过的结果只在上表计一次。

| 原项 | e25b22d 已编码的行为与定位 | 本次默认／模拟 A | 历史 MySQL C | 历史浏览器 D/P | 未闭合范围或后续版本 |
|---|---|---|---|---|---|
| 01 买家成本 | #66 在命令完成后投影 quote/order，按角色处理微信关单及售后嵌套订单。[ApiRouter L615](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L615)、[ApiRouter L478](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L478)、[ApiRouter L510](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L510) | [BuyerTradeResponseTest L31](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-app/src/test/java/com/yifulu/market/trigger/BuyerTradeResponseTest.java#L31) 校验字段集合，[CheckoutHttpContractTest L47](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-app/src/test/java/com/yifulu/market/verification/CheckoutHttpContractTest.java#L47) 比较首响／重放，另见 R408 | M013 同键重放；未逐字段验证全部入口 | 无逐路由专项 | 买家、财务、商家及跨租户的字段断言须按入口列证。 |
| 02 HTTP 字段授权 | 交易模型有显式投影，通用响应仍经 [ApiRouter L911](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L911)，生成器默认空 data schema 见 [ApiSchemaExporter L119](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/verification/java/com/yifulu/market/verification/ApiSchemaExporter.java#L119)。73/28 的逐键核对见[命令表](commands.md)。 | 上述交易测试 | 无逐角色全量专项 | 无逐字段专项 | 动态 Map、字符串快照、专用路由、五个读视图、嵌套字段仍需逐角色证据。后续 `a860f1b` 测五视图，`73f2139` 拆部分入参。 |
| 03 聚合类型稳定性 | #68 固定类型编码，持久化使用历史名称。[Aggregate L4](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-domain/src/main/java/com/yifulu/market/domain/shared/Aggregate.java#L4)、[AggregateCodeCompatibilityTest L100](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-app/src/test/java/com/yifulu/market/AggregateCodeCompatibilityTest.java#L100) | 兼容测试 3/3，含旧版生成的加密回执 [AggregateCodeCompatibilityTest L112](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-app/src/test/java/com/yifulu/market/AggregateCodeCompatibilityTest.java#L112) | PiiEncryptionAndBackupIT 覆盖现有加密／恢复 | 无专项 | 缺双版本进程交替写读每一类历史对象的证明。 |
| 04 幂等、审计与事件 | 常规回执键、保存及解码见 [CaseSupport L120](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L120)、[CaseSupport L133](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L133)、[CaseSupport L152](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L152)。事件用稳定类型 [CaseSupport L157](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L157)。供应商另用外部键 [FulfillmentCases L98](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/FulfillmentCases.java#L98)。 | StableReceiptTypeTest 1/1 | M013 同键并发，M009 Outbox/Inbox | 无异常恢复专项 | 异常回查 [CaseSupport L142](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L142) 与正常重放授权不同；见 E08、后续 `986363e`。所有历史指纹及下游消费者仍缺逐项验证。 |
| 05 快照字段、密文和 AAD | 字段迁移 [SnapshotUpcasters L30](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-infrastructure/src/main/java/com/yifulu/market/infrastructure/json/SnapshotUpcasters.java#L30)，敏感集合和加密判定 [AggregateEnvelopeCipher L51](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-infrastructure/src/main/java/com/yifulu/market/infrastructure/security/AggregateEnvelopeCipher.java#L51)、[AggregateEnvelopeCipher L368](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-infrastructure/src/main/java/com/yifulu/market/infrastructure/security/AggregateEnvelopeCipher.java#L368)，加密入口 [AggregateEnvelopeCipher L375](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-infrastructure/src/main/java/com/yifulu/market/infrastructure/security/AggregateEnvelopeCipher.java#L375) | T145，历史密文回执 | PiiEncryptionAndBackupIT | 无专项 | 已验证样本之外的字段改名、所有历史 AAD、双版本轮换仍需证据。 |
| 06 混批、定价与运费 | #69 提取 CheckoutPricing、CheckoutFreight；预览按混批条件计价。[CheckoutCases L59](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CheckoutCases.java#L59)、[CheckoutCases L134](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CheckoutCases.java#L134) | CheckoutPricingRulesTest 2/2、R408 | M019 只对库存失败回滚作证 | 无价格组合专项 | 同时改价、议价有效期、购物车暂存与旧快照在每个组合上的一致性未逐项重跑。 |
| 07 退款分配与记账 | #71 提取履约数量分配；申请阶段定金额，确认阶段按订单与库存业务键分配。[RefundBudget L62](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-domain/src/main/java/com/yifulu/market/domain/trade/RefundBudget.java#L62)、[AfterSalesCases L318](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L318) | RefundFulfillmentAllocationTest 1/1、W042 | M016 涉及退款串行；无此分配器的专项并发记录 | 无专项 | 并发确认、重复渠道事实与金额尾差的笛卡尔组合未验；真实退款资金未知。 |
| 08 证据授权和两种对账 | #72 分出 [EvidenceCases L16](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/EvidenceCases.java#L16) 与 [ReconciliationCases L21](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/ReconciliationCases.java#L21)。汇总和明细算法仍同类，见 [ReconciliationCases L102](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/ReconciliationCases.java#L102)、[ReconciliationCases L169](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/ReconciliationCases.java#L169)。 | T163、T166 | M017 窗口，M018 迟到收款及 5k 行对账 | 无上传故障专项 | 两算法独立提取仍有余项；文件发布与恢复的后续反例见 E01–E07、E10。 |
| 09 收款、派单与补偿 | [PaymentCases L275](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L275)、[PaymentCases L335](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L335) 同一事务认领派单；[WechatPaymentCases L397](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/WechatPaymentCases.java#L397) 仍承载补偿遍历。 | W035、W038、W040 | M018 银行迟到款 | 无实付证据 | 后续 `61faf13`、`4ad1935` 分离事务内库存及微信补偿职责。渠道未知结果的真实查单与资金核销未验。 |
| 10 通用写仓储 | #70 注入 CheckoutStockRepository，在当前事务适配预留。[CheckoutCases L227](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CheckoutCases.java#L227)、[TransactionalCheckoutStockRepository L26](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-infrastructure/src/main/java/com/yifulu/market/infrastructure/adapter/repository/TransactionalCheckoutStockRepository.java#L26) | ArchitectureTest 6/6 含结算访问约束 | M019 第二笔库存失败，第一笔预留和报价 claim 回滚；M006/M012 覆盖并发 | 无专项 | 宽 Repository 仍可由其他用例取得；全域端口及 Trigger 写入限制须逐个核验。 |
| 11 JDBC 事务、分页、投影 | 重试、只读、轮换、分页和写投影同处 [JdbcUnitOfWork L58](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/JdbcUnitOfWork.java#L58)、[JdbcUnitOfWork L106](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/JdbcUnitOfWork.java#L106)、[JdbcUnitOfWork L199](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/JdbcUnitOfWork.java#L199)、[JdbcUnitOfWork L455](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/JdbcUnitOfWork.java#L455)、[JdbcUnitOfWork L609](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-infrastructure/src/main/java/com/yifulu/market/infrastructure/persistence/JdbcUnitOfWork.java#L609)。 | 常规构建 | M010 读写锁，M011 投影回滚及分页，两个 M014 分别验证库存并发与 keyset 分页，Pii IT 验恢复 | 无分页兼容专项 | `364e726`、`9aa4752` 后续拆分。全部历史游标在 File/MySQL 间对等未验。 |
| 12 长作用域命名 | CheckoutCases 已用 actor、command 等业务名，[AfterSalesCases L21](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L21) 仍使用 Actor a。 | 编译和现有测试通过 | 无命名专项 | 无专项 | 基线缺全 Case 命名门禁；后续 `0435034`、`08a8dda` 涉及门禁与干净检出。 |
| 13 浏览器红冲 | #67 定位目标发票行，等待同 ID 的 POST 响应，断言 ID、状态并回读。[live-behavioral-e2e.cjs L1944](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/verification/js/live-behavioral-e2e.cjs#L1944)、[live-behavioral-e2e.cjs L1953](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/verification/js/live-behavioral-e2e.cjs#L1953)、[live-behavioral-e2e.cjs L1967](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/verification/js/live-behavioral-e2e.cjs#L1967) | 无真实 UI 执行 | C 同树历史 SpringMySqlBrowserE2EIT 通过 | D 原轮 B005 失败；P 同树历史 B005 通过 | 一次 9/9 未给出重复运行的失败率；后续 B008 在 `2de3bcf` 用卖家中心按钮、商家导航、表单和未保存提示替换全局定位；该提交说明提及 job 140880545337，未独立核对其页面状态。子进程通信见 E09。 |

### 独立审查追加的七个入口

| 原审查位置 | 本基线追踪 | 执行证据范围 |
|---|---|---|
| 售后页嵌套订单 | [ResourceQueryService L413](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/ResourceQueryService.java#L413)、[ApiRouter L510](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L510) | A [BuyerTradeResponseTest L45](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-app/src/test/java/com/yifulu/market/trigger/BuyerTradeResponseTest.java#L45) 核对嵌套买家订单；全主体嵌套组合未验。 |
| 买家撤单 | [PaymentCases L285](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/PaymentCases.java#L285) → [ApiRouter L616](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L616) | A 有交易响应测试；此路由单独重复请求的真库证据未定位。 |
| 微信关单 | [WechatPaymentCases L169](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/WechatPaymentCases.java#L169) → [ApiRouter L478](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-trigger/src/main/java/com/yifulu/market/trigger/ApiRouter.java#L478) | A 模拟渠道；真机未验。 |
| 一般回执 | [CaseSupport L120](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L120)、[CaseSupport L128](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L128)、[CaseSupport L142](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/CaseSupport.java#L142) | A 稳定类型，C/M013 同键；异常回查另见 E08。 |
| 供应商运单回执 | [FulfillmentCases L98](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/FulfillmentCases.java#L98)、[FulfillmentCases L114](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/FulfillmentCases.java#L114)、[FulfillmentCases L131](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/FulfillmentCases.java#L131) | 源码确认独立命名空间；M013 未单列供应商凭据撤销。 |
| 退款金额先行 | [RefundBudget L62](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-domain/src/main/java/com/yifulu/market/domain/trade/RefundBudget.java#L62) → [AfterSalesCases L318](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/market-case/src/main/java/com/yifulu/market/cases/AfterSalesCases.java#L318) | A 履约分配、W042；渠道实付未验。 |
| dataSchema | [ApiSchemaExporter L114](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/verification/java/com/yifulu/market/verification/ApiSchemaExporter.java#L114)、[ApiSchemaExporter L119](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/verification/java/com/yifulu/market/verification/ApiSchemaExporter.java#L119) | 已核对生成器；逐角色 HTTP 字段允许集仍有缺口。 |

## 分批计划与贯穿门禁

以下提交在本地 Git 中都是 e25b22d 的祖先（含自身）。每批的交付与验收上限可按发现编号复查。计划中的优先级、回滚条件与前置关系见[PR-00 分批原文][plan]。

| 批次 | 本基线已纳入的交付 | 门禁实况和余项 |
|---|---|---|
| 00 | `e12f16e` #65 源码、依赖、命令、输出面、输入 | 五份附件保留在[原文][pr00]。本次更新源码、模块／域依赖、签名与执行记录；原轮红灯 D 保留。 |
| 01 | `ee08ac0` #66 买家交易投影 | 01、02、04。首响／重放与部分交易返回已测，73 项全面 DTO、跨租户矩阵和客户端差异未逐一验收。 |
| 02 | `8d61a81` #68 类型编码与历史 fixture | 03–05。旧回执及加密样本可读；双版本滚动和所有消费者未举证。 |
| 03 | `29b41bc` #69 混批、报价与运费 | 06、12。纯规则与离线交易有记录，全组合并发和命名验收仍有缺口。 |
| 04 | `bd7acf2` #70 结算库存的窄事务仓储 | 10、11。M019 给出原事务回滚证据；各域包迁移与全部 adapter 未闭合。 |
| 05 | `eff2017` #71 提取履约退款数量分配 | 07。金额在申请时确定；真实并发、随机守恒与重复事实组合的专项证据不足。 |
| 06 | `e25b22d` #72 分离证据访问与财务对账 | 08、09、11。交付到 06a；支付补偿、JDBC 及后续文件故障各有独立版本。 |
| 贯穿门禁 | `a4d0181` #67 修复 B005；ArchUnit 与历史 MySQL/浏览器见 A、C、P | 13。基线前端生成物无差异、HTTP 重启、独立客户端交付检查及每批云端 CI run 未逐项取证。 |

## 第二轮 E01–E10 与专项版本

[evidence.md 原始记录](evidence.md) 保留各项反例、初步判定和基线源码行号。以下表格给出本次可独立定位的原件及其边界。[红绿摘录与 SHA-256](run-records.md)

| 项 | 对应原件 | 可核实的结论和版本边界 |
|---|---|---|
| E01 提交无回执 | E 旧专项，G 修复后套件 | 旧版提交后回查失败导致引用文件消失；新版十项专项通过。 |
| E02 死锁重试 | E、G | 旧版有两个最终文件，G 的专项套件包含重试后的文件与审计唯一性断言。 |
| E03 同键和撤权 | E、F、G | E 有同键残留与撤权红灯；F 自定义角色定义先提交触发 1/10 失败，G 为 10/10。 |
| E04 文件未写完 | 基线见 E04，后续 `54d7d6f` | 可核代码中的发布次序。ext4 限额 4096 的数字来自原记录，未定位原始执行日志。 |
| E05 删除异常 | 同一后续提交及 E05 原记录 | 可核异常传播与发布后的清理分支。目录模式 0500 的现场输出未独立取得。 |
| E06 发布后进程终止 | J、K 与后续 PiiEncryptionAndBackupIT | J 为套件结果；K 留有旧包恢复、一个合法引用与一个孤儿文件。halt 的断言应随对应版本测试源核查。 |
| E07 零引用、卷缺失 | L、M、`bbc427a` | 对照缺目录与实际空目录；修复前同套件失败，修复后通过。 |
| E08 异常回查撤权 | `986363e` 的 CaseSupport、FulfillmentCases 与 ReceiptRecoveryAuthorizationTest | 能定位修复及断言；本表缺绑定该修复 SHA 的独立运行原件。 |
| E09 fork 标准流 | 原记录所述 #74；子进程 I/O 修改见 `8262582`、`47cbde2`、`4bf3100`（#83） | O 是浏览器断言失败，H 是备份 footer 先失败，I 是后续集成 16/16。三者均不能确认 #74 的 std/in 事件。该次 CI 的 run ID、fork dump 与原日志待补。 |
| E10 归档成员与数据库引用 | J、K；旧版负例见 Q，归档修复见 `2fa22cf` | 对归档成员核对业务键、字节数和摘要。K 验旧档自定义 AAD、额外合法文件可恢复，以及第二连接更改后拒绝发布。 |

## 复核命令

在含上述 Git 对象的仓库根使用 PowerShell 7、Java/JDK 17（含 jdeps）、Maven 3.8.8 和 Python 3.10+。新导出目录避开已编译的其他分支。`-o` 使用已缓存的依赖；首次准备缓存可去掉该参数。本次 A/B 原件位于本工作树 `.build/r2-audit-1795852383095/{verify.txt,dependency-tree.txt}`。附件保留 Maven 的构建输出，去除行尾空白；verify 展示副本只取 `[INFO]` 行，原件的哈希见运行记录。

~~~powershell
$ErrorActionPreference = 'Stop'
$base = 'e25b22db841f3b9d7fcb2e2736f1b14893163ca0'
$snap = (New-Item -Type Directory -Path ".build/accept-$([guid]::NewGuid())" -Force).FullName
git archive --format=tar "--output=$snap/source.tar" $base
if ($LASTEXITCODE) { throw 'git archive failed' }
tar -xf "$snap/source.tar" -C $snap
if ($LASTEXITCODE) { throw 'tar failed' }
Push-Location $snap
try {
    $env:JAVA_TOOL_OPTIONS = '-Xmx256m -XX:ActiveProcessorCount=2 -XX:+UseSerialGC'
    mvn -o -B -ntp org.apache.maven.plugins:maven-dependency-plugin:3.8.1:tree '-Dincludes=com.yifulu:*' *> dependency-tree.txt
    if ($LASTEXITCODE) { throw 'dependency tree failed' }
    mvn -o -B -ntp verify *> verify.txt
    if ($LASTEXITCODE) { throw 'verify failed' }
} finally { Pop-Location }
python docs/engineering/ddd-r2-acceptance/check_baseline.py $snap
if ($LASTEXITCODE) { throw 'indexes differ' }
git show -s --format='%h %T %s' $base 2bd5d0e
git log --oneline 750b967..$base
Get-FileHash -Algorithm SHA256 -LiteralPath "$snap/verify.txt", "$snap/dependency-tree.txt"
~~~

新跑的日志包含耗时和路径，原件 SHA-256 用于识别既有文件；重跑时对照用例名、跳过数、模块结果和退出码。

重跑真实 MySQL 和浏览器需在隔离的 `*_test` 库准备基线迁移，按固定版工作流设置 `ALLOW_TEST_DATABASE`、`MYSQL_TEST_URL` 及测试用户凭据，准备客户端、控制台构建、Chrome 与浏览器驱动依赖，再在该快照串行运行 `mvn -B -ntp -Pmysql-it verify`。保留 Failsafe 报告、浏览器结果 JSON、Maven 退出码及实际 SHA。云端 CI 要另取对应 run 和 job 结果。[quality-gate.yml L1](https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/.github/workflows/quality-gate.yml#L1)

[pr00]: https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/docs/engineering/ddd-pr00/README.md
[olddeps]: https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/docs/engineering/ddd-pr00/dependencies.md
[plan]: https://github.com/ProfessorZJH/yifulu-clearance-wholesale/blob/e25b22db841f3b9d7fcb2e2736f1b14893163ca0/docs/engineering/ddd-pr00/README.md#L122
