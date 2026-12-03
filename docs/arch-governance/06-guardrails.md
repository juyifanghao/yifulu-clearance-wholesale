# 自动化防回归规则

> 本台账仅登记**已落地且随本地预检 / CI 自动执行**的机械门禁；所有棘轮与治理门禁均配备反向证伪测试（Negative Falsification Test），确保一旦引入违规代码必定拦截失败。

## 1. 核心分层与纯洁性门禁（`market-app/src/test/java/com/yifulu/market/ArchitectureTest.java`）

| 规则 | 作用 |
|---|---|
| `domain_aggregates_have_a_stable_code_and_explicit_location` | 聚合必须带 `@AggregateCode` 且位于 `..domain.*.model.aggregate..` |
| `domain_ports_reside_with_their_subdomain` | `*Port` 必须是 `..domain.*.adapter.port` 接口 |
| `value_objects_do_not_access_repositories_or_ports` | 值对象不得依赖仓储/Port/UnitOfWork |
| `domain_value_objects_are_immutable` | `..domain.*.model.valobj..` 值对象字段必须全部 `final` |
| `api_and_domain_do_not_use_floating_point_fields` | `api.dto` 与 `domain` 严禁 `float`/`double`/`Float`/`Double` 字段，金额一律整数分 |
| `api_dtos_do_not_use_domain_or_persistence_object_suffixes` / `persistence_pos_reside_in_infrastructure_dao_po` / `inner_layers_do_not_depend_on_persistence_pos` | DTO / VO / PO 分层后缀与归属包强隔离，禁止 PO 向内层泄漏 |
| `only_projected_envelopes_encode_trigger_json` | 只有 `HttpEnvelope` 可编码触发层 JSON |
| `http_dtos_do_not_embed_internal_models` | HTTP DTO 不得嵌入 domain/case/infra/trigger/app |
| `triggers_cannot_open_transactions_or_use_repositories` | trigger 不得使用 UoW/Repository |
| `domain_is_framework_free` / `case_layer_does_not_depend_outward` / `trigger_does_not_own_persistence` / `infrastructure_does_not_depend_inward_on_application` | 七模块依赖方向单向锁定 |
| `non_spring_packages_remain_pure_jdk` | `types` / `api` / `app`（非 `spring`）保持纯 JDK |
| `checkout_reserves_stock_through_its_repository` | 下单不得绕过库存仓储直接调聚合 `reserve` |

## 2. 架构治理与交付证据门禁（BATCH-01 ～ BATCH-11）

| 编号 | 规则 | 作用 |
|---|---|---|
| GUARD-01 | 每个具体 `Aggregate` 必须在 `AggregateTypes.ALL` 注册且无重复（`AggregateRegistryTest`） | 防止运行期 “Unregistered aggregate” |
| GUARD-02 | 每个 `ReadView` 必须在 `ReadAccessPolicy.matrix()` 中有规则；权限前缀正确；`shipments` 列表/资源可见性对齐被测试锁定（`ReadAccessMatrixTest`） | 防止读路由漏配 RBAC 规则 |
| GUARD-03 | `domain` 不得调用 `Instant.now` / `System.currentTimeMillis` / `UUID.randomUUID` / `Math.random`（`ArchitectureTest.domain_is_deterministic`） | 聚合重放与测试确定性 |
| GUARD-04 | `domain` / `case` 不得依赖 `java.sql` / `java.net` / `java.io` / `java.nio.file`（`ArchitectureTest`） | 分层纯洁性与可移植性 |
| GUARD-06 | 验证 summary 必须绑定 `commit` / `dirty=false` / `startedAt` / `finishedAt`，且 commit 等于当前清洁 `HEAD`；core/http/client 最低通过数 200/60/35 | 已接入 `check_delivery.py` 与 `DeliveryAndBaselineGateTest` |
| GUARD-07 | `tools/generate_baseline.py --check`：基线 JSON 与真实契约/SQL+Java 双目录迁移/小程序配置一致，且 README / api README / docs README / product 00 计数零漂移 | 已接入 `check_delivery.py` 与 `pre_pr_check.py` |
| GUARD-08 | `LIVE_MODE=true` 且 `PII_ALLOW_PLAINTEXT_READ` 缺省时必须 fail-closed；显式值优先（`PiiPlaintextDefaultTest`） | 生产环境敏感聚合密文强保护 |

## 3. 棘轮式 DDD 可读性、幂等内核与锁读门禁（`market-app/src/test/java/com/yifulu/market/CodeHygieneArchitectureTest.java`）

> 以下 7 条 ArchUnit 规则均附带同文件测试态反向证伪 `@Test`（断言 `assertThrows(AssertionError.class, ...)`），确保一旦引入违规字节码必定触发构建失败。

| 编号 | 规则 | 作用 |
|---|---|---|
| GUARD-05 | `only_case_support_creates_command_receipts` | 禁止 `CaseSupport` 之外的任何生产类调用 `new CommandReceipt(...)` 或 `CommandReceipt::new` 私自写入第二套幂等回执（仅按方法级精确豁免 `LogisticsQueryCases.issueWaybill` 的 `WaybillPending -> 外部承运商 -> WaybillResult` 两阶段意图-事实协议） |
| GUARD-09 | `legacy_container_classes_do_not_gain_new_nested_types` | 冻结剩余 5 个历史 DTO 容器（`CommandRequests`、`DedicatedRequests`、`ScalarRequests`、`CommandResponses`、`ReadResponses`）既有嵌套类型白名单，禁止新增嵌套类 |
| GUARD-10 | `new_api_dto_top_level_classes_use_request_or_response_dto_suffix` | `com.yifulu.market.api.dto` 中除冻结历史白名单（9 类）外，新增顶层类型必须以 `RequestDTO` 或 `ResponseDTO` 结尾 |
| GUARD-11 | `new_aggregates_are_top_level_classes` | 历史嵌套聚合白名单已清零（`0` 项残留），全仓 100% 具体 `Aggregate` 必须为独立文件顶层类 |
| GUARD-12 | `new_aggregates_stay_within_cohesive_field_budget` | 剔除 `Aggregate` 公共头字段后，具体 `Aggregate` 裸原始类型/`String` 字段不得超过 12 个；仅剩 4 个历史裸标量宽聚合（`Shipment`=13、`WechatShippingSync`=15、`InvoiceRequest`=20、`WholesaleOffer`=13）按现状上限棘轮封顶 |
| GUARD-13 | `case_classes_other_than_legacy_case_support_do_not_expose_public_instance_fields` | `com.yifulu.market.cases` 中除历史 `CaseSupport` 外，禁止声明 `public` 非静态字段 |
| GUARD-14 | `concrete_repositories_explicitly_declare_find_for_update` | 所有实现 `com.yifulu.market.domain.shared.Repository` 的非抽象生产类（`JdbcRepository`、`MemoryUnitOfWork.Tx` 等）必须显式声明非抽象 `findForUpdate(Class, String)` 方法，防止未来基类/默认实现静默将悲观排他锁退化为普通读取 |

## 4. Phase 3 FINAL 受控契约、类型安全与跨端防退化门禁

| 编号 | 规则 / 测试套件 | 载体与执行入口 | 作用与反证保护 |
|---|---|---|---|
| GUARD-15 | 受控 `ErrorCode` 与显式 HTTP 状态分类门禁 | `ErrorCodeGovernanceTest.java`（`mvn test`）+ `verification/python/test_error_code_gates.py` | 锁定全仓 `>= 395` 个受控 `ErrorCode` 唯一注册且常量名等于线上码、`HttpStatusMapper` 按显式 `ErrorCategory` 零子串猜测映射、`CaseSupport.isDefiniteActionRejection` 保护 `UNKNOWN` 渠道状态、`market-{api,domain,case,trigger}` 静态裸字符串 `BusinessException` 恒为 `0` |
| GUARD-16 | 领域枚举、权限目录与命令/事件权威标识门禁 | `IdentifierAndEnumGovernanceTest.java`（`mvn test`） | 锁定领域枚举 `CodedEnum.invalidError()` 强类型返回、`PermissionCatalog` 26 项权限常量与 `market-case` 零裸权限字符串、`CommandId`（83 回执动作 / 81 HTTP 命令）与 `OutboxEventType` / `AuditAction` 双射唯一且零裸字符串调用 |
| GUARD-17 | 外部网关 JSON 类型收窄、事务锁序与窄接口装配门禁 | `TypeSafetyAndGatewayHardeningTest.java`（`mvn test`） | 验证物流轨迹/电子面单/微信登录/微信发货 4 个外部 HTTP 适配器经 `GatewayJsonMaps` 将畸形 JSON/错型字段/非法时间一律转为受控 `BusinessException`；锁定密钥轮换与微信退款写事务锁序及 `RuntimeWiring` 窄能力接口装配 |
| GUARD-18 | 生产 Java 源码零通配符 `import` 门禁 | `tools/check_delivery.py`（`check_production_java_wildcard_imports`）+ `verification/python/test_code_hygiene_gates.py` | 剥离注释/字符串/文本块后扫描 `market-*/src/main/java/**/*.java`，一旦出现 `import xxx.*;` 或 `import static xxx.*;` 立即阻断交付；Python 单测覆盖单行/多行/静态通配符反例与注释/字符串免误报正例 |
| GUARD-19 | 小程序全页面 `checkJs` 静态类型检查门禁 | `clients/mini-program/jsconfig.json` + `npm --prefix clients/admin-web run test:mp-checkjs`（已接入 `test:fe-all` 与 `pre_pr_check.py`） | 对小程序 `types/wx.d.ts`、`app.js`、`config.js`、`generated/commands.js`、14 个 `utils`、1 个 `component` 与全部 15 个 `pages`（共 34 个文件）执行 `tsc --noEmit` 静态类型检查 |
| GUARD-20 | 管理端与小程序边界质量与时区/金额精度门禁 | `verification/js/fe-final05-quality.test.mjs`（`test:fe-all`） | 锁定 `withMerchantError` 保留 `txOutcome/requestId/replayed`、发货有效期空值/非法值防御、清仓报价整数分精确预览、`Asia/Shanghai` 跨日格式化、`localStorage`/自定义事件解析窄化及小程序 `jsconfig.json` 全目录覆盖断言 |
