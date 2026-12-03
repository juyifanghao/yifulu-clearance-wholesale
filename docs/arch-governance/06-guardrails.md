# 自动化防回归规则

> 只登记**已落地并能执行**的规则；计划中的规则标注 `PLANNED`。

## 已存在（`market-app/src/test/java/com/yifulu/market/ArchitectureTest.java`）

| 规则 | 作用 |
|---|---|
| `domain_aggregates_have_a_stable_code_and_explicit_location` | 聚合必须带 `@AggregateCode` 且位于 `..domain.*.model.aggregate..` |
| `domain_ports_reside_with_their_subdomain` | `*Port` 必须是 `..domain.*.adapter.port` 接口 |
| `value_objects_do_not_access_repositories_or_ports` | 值对象不得依赖仓储/Port/UnitOfWork |
| `only_projected_envelopes_encode_trigger_json` | 只有 `HttpEnvelope` 可编码触发层 JSON |
| `http_dtos_do_not_embed_internal_models` | HTTP DTO 不得嵌入 domain/case/infra/trigger/app |
| `triggers_cannot_open_transactions_or_use_repositories` | trigger 不得使用 UoW/Repository |
| `domain_is_framework_free` / `case_layer_does_not_depend_outward` / `trigger_does_not_own_persistence` / `infrastructure_does_not_depend_inward_on_application` | 分层方向 |
| `non_spring_packages_remain_pure_jdk` | types/api/app(非 spring) 纯 JDK |
| `checkout_reserves_stock_through_its_repository` | 下单不得绕过库存仓储 |

## 本治理分支新增（BATCH-01 / BATCH-05）

| 编号 | 规则 | 作用 |
|---|---|---|
| GUARD-01 | 每个具体 `Aggregate` 必须在 `AggregateTypes.ALL` 注册且无重复（`AggregateRegistryTest`） | 防止运行期 “Unregistered aggregate” |
| GUARD-03 | domain 不得调用 `Instant.now` / `System.currentTimeMillis` / `UUID.randomUUID` / `Math.random` | 可测试性/确定性 |
| GUARD-04 | domain/case 不得依赖 `java.sql` / `java.net` / `java.io` / `java.nio.file` | 分层/可移植 |
| GUARD-07 | `tools/generate_baseline.py --check`：基线 JSON 与真实契约/迁移/小程序配置一致，且 README/api/README/docs README/product 00 的计数不漂移 | BATCH-05；已接入 `check_delivery.py` |
| GUARD-06 | 验证 summary 必须绑定 `commit`/`startedAt`/`finishedAt`，且 commit 等于当前 HEAD；core/http/client 最低通过数 200/60/35 | BATCH-06；已接入 `check_delivery.py` |
| GUARD-02 | 每个 `ReadView` 必须在 `ReadAccessPolicy.matrix()` 中有规则；权限前缀正确；`shipments` 列表/资源可见性对齐被测试锁定 | BATCH-07；`ReadAccessMatrixTest` |
| GUARD-08 | `LIVE_MODE=true` 且 `PII_ALLOW_PLAINTEXT_READ` 缺省时必须 fail-closed；显式值优先 | BATCH-11；`PiiPlaintextDefaultTest` |

## 棘轮式 DDD 可读性与代码卫生门禁（`market-app/src/test/java/com/yifulu/market/CodeHygieneArchitectureTest.java`）

> 以下 5 条 ArchUnit 规则均采用棘轮冻结白名单（允许历史类逐步迁出/瘦身，禁止新增违规），并附带同文件测试态反例证伪 `@Test` 验证规则确实会拦截违规字节码。

| 编号 | 规则 | 作用 |
|---|---|---|
| GUARD-09 | `legacy_container_classes_do_not_gain_new_nested_types` | 冻结剩余 5 个历史 DTO 容器（`CommandRequests`、`DedicatedRequests`、`ScalarRequests`、`CommandResponses`、`ReadResponses`）既有嵌套类型白名单，禁止新增嵌套类（原 `Records` 容器已拆清消除） |
| GUARD-10 | `new_api_dto_top_level_classes_use_request_or_response_dto_suffix` | `com.yifulu.market.api.dto` 中除冻结历史白名单（9 类）外，新增顶层类型必须以 `RequestDTO` 或 `ResponseDTO` 结尾 |
| GUARD-11 | `new_aggregates_are_top_level_classes` | 历史嵌套聚合白名单已清零（`0` 项残留），全仓 100% 具体 `Aggregate` 必须为独立文件顶层类 |
| GUARD-12 | `new_aggregates_stay_within_cohesive_field_budget` | 剔除 `Aggregate` 公共头字段后，具体 `Aggregate` 裸原始类型/`String` 字段不得超过 12 个；仅剩 4 个历史裸标量宽聚合按现状上限棘轮封顶，不惩罚内聚 VO 字段 |
| GUARD-13 | `case_classes_other_than_legacy_case_support_do_not_expose_public_instance_fields` | `com.yifulu.market.cases` 中除历史 `CaseSupport` 外，禁止声明 `public` 非静态字段 |

## 计划中

| 编号 | 规则 | 依赖 |
|---|---|---|
| GUARD-05 | `CaseSupport` 之外不得出现第二套幂等回执写入（`LogisticsQueryCases.issueWaybill` 的意图-事实流程除外，单独建模） | BATCH-08 CommandKernel |
