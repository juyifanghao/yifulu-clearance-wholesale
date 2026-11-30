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
| GUARD-02 | 每个 `ReadView` 必须在 `ReadAccessPolicy.matrix()` 中有规则；权限前缀正确；`shipments` 的列表/资源分叉被测试显式锁定 | BATCH-07；`ReadAccessMatrixTest` |
| GUARD-08 | `LIVE_MODE=true` 且 `PII_ALLOW_PLAINTEXT_READ` 缺省时必须 fail-closed；显式值优先 | BATCH-11；`PiiPlaintextDefaultTest` |

## 计划中

| 编号 | 规则 | 依赖 |
|---|---|---|
| GUARD-05 | `CaseSupport` 之外不得出现第二套幂等回执写入（`LogisticsQueryCases.issueWaybill` 的意图-事实流程除外，单独建模） | BATCH-08 CommandKernel |