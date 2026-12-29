# HTTP 请求与历史命令契约

> 更新：2026-12-29。代码基准：`main @ 618ad136`（对齐 `#834` 双契约单次解码快路径优化）。

当前 `market-api/src/main/java/com/yifulu/market/api/dto/` 下共 **210 个 Java 源文件（204 个 record DTO）**；已注册写命令共 **88 个**（详见 [command-registry.json](command-registry.json) 与 [openapi.json](openapi.json)），由 `market-trigger/http/` 下 **18 个 Spring MVC `@RestController`** 统一承载。早期集中式容器 `CommandRequests`、`ScalarRequests`、`DedicatedRequests` 及 `ApiRouter` 均已拆分为独立 DTO 文件与分域 Controller。

| 注册入口（`DUAL_CONTRACT_PUBLISHED_TYPES` 双契约 9 条） | HTTP 请求中独立定义的值 |
| --- | --- |
| `merchant.review`、`merchant.sellerType` | 商家类型 |
| `category.save` | 交易场景集合 |
| `clearance.create`、`clearance.revise` | 披露、交付方式、履约模式，创建时另有资产行 |
| `wholesale.create`、`wholesale.revise`、`wholesale.reprice` | 创建与改价共用阶梯，创建与修订共用交付方式和履约模式 |
| `checkout.preview` | 选购行、交付地址与自提信息 |

这 **9 条历史双契约写命令**在 `market-api` 的独立 DTO record 中定义 HTTP 输入（登记于 `StrictRecordJsonHttpMessageConverter.DUAL_CONTRACT_PUBLISHED_TYPES`）。Trigger 严格解码后通过 `CommandRequestMapper` 构造原有 Case 命令；交付、披露、资产行和阶梯仍调用领域构造器做值校验和规范化。Case 继续对规范化后的命令 JSON 计算回执指纹，业务命令码、actor 和幂等键沿用原路径。

其余 **79 条写命令**走单契约独立 DTO record（不含双契约回退），涵盖订单、支付、履约、售后、开票、供应链、账户治理与平台运维等全部新增及现有命令；专用非命令 POST 路由同样使用各自独立的 RequestDTO（微信通知把原始报文 `String` 交给验签入口；登出、供应商密钥签发及运行后台任务通过路径、会话或请求头取参）。

## 固定的 javaType 和 schema 名称

每个注册项分别声明解码类和固定的发布名。`type()` 供严格解码，`publishedType()` 提供原 schema 的结构，`publishedName()` 保留原命令后缀。导出器由固定前缀和发布名组合出 `com.yifulu.market.cases.Commands$Preview`、`CommandsPreview` 等标识。两个复用同一结构的暂停/恢复命令继续分别发布 `MerchantSuspend` 和 `MerchantRestore`。`javaType` 是稳定的契约标识，兼容范围涵盖 HTTP wire、生成客户端与发布的元数据（不承诺旧 FQN 的 JVM 二进制兼容）。

## 回放与拒绝矩阵

| 范围 | 历史来源 | 可复核的断言 |
| --- | --- | --- |
| 9 个双契约领域映射入口 | `e347345` 真实 HTTP 写入的 9 份合成回执、原始请求与完整响应数据 | 临时目录打开文件库，按原 actor、key 和 wire 重放，逐条比对完整 data，全部回执及指纹保持相等。预览保留空白和省略字段，同键改变数量返回 409 |
| 同一批 9 个入口的多错输入 | `e347345` 的 27 次 HTTP 观察 | 每个入口分别保留双错、仅修第一处、仅修第二处的 422 错误，见下表 |
| 早期 64 个标量入口 | `743f401` 的 192 次 HTTP 拒绝及旧发布名 | 按入口比对错类型、修第一字段（单字段改发数组）、未知字段及回执总数，详见 [标量矩阵](../../market-app/src/test/resources/request-contracts/743f401-scalar-errors.csv) |
| 现行 88 个写命令与 50 个非命令端点 | `openapi.json` / `command-registry.json` 与 `market-app/src/test/java/` 现行测试 | 由 `OpenApiExportRunnerTest`、`CommandRequestContractTest`、`StrictDualCommandFastPathTest`、`generate_client_contracts.py --check` 及各 Controller/Case 回归测试共同守卫（原 `command-http-matrix.csv`、`tools/check_command_http_matrix.py` 与 `tools/verify.py` 已随迁移退役删除） |
| 旧 73 份独立文件快照 | 本地 `743f401` 公共 HTTP 写入 | 历史回放记录：72 份相同 data，原会话已注销的一份返回 401，73 份库的完整回执列表逐一相等 |

`CommandRequestContractTest` 与 `StrictDualCommandFastPathTest` 随 `mvn -B -ntp test` 运行。九种历史输入在 [HTTP 样本](../../market-app/src/test/resources/request-contracts/e347345-replay-http.json) 中，配套的[最小文件库](../../market-app/src/test/resources/request-contracts/e347345-replay-store.json)保留九条原回执和鉴权所需的合成记录；测试运行时签发临时会话。全仓权威校验与契约零漂移检查统一运行：

```sh
mvn -B -ntp test
python tools/pre_pr_check.py
```

## 双契约快路径解码与多处输入首错优先级（`#834` / `e29c9f9f`）

`StrictRecordJsonHttpMessageConverter` 对 `DUAL_CONTRACT_PUBLISHED_TYPES` 中的 **9 条**历史双契约写命令实行**快/慢路径分离**：

1. **正常快路径（零二次 Jackson 往返）**：先执行**单次 `codec.decode(rawUtf8, clazz)`** 解析目标 DTO，解码成功后立即调用纯 Java `CommandRequestMapper.validatePublishedDomainContract(decoded)` 执行领域值对象构造与规范化校验，不再做第二次 Jackson 编解码往返。
2. **错误慢路径（保真历史首错码）**：仅当 `codec.decode(rawUtf8, clazz)` 抛出 `BusinessException` 时，才进入慢路径调用 `codec.decode(rawUtf8, publishedType)` 复核历史嵌套字段的错误码优先级；若历史类型解码未报错，仍抛出 DTO 的原 `BusinessException`。该慢路径不会调用任何 Case。

该行为由 `CommandRequestContractTest`（全量双错回放保真）与 `StrictDualCommandFastPathTest`（快路径仅发生单次 `codec.decode`、慢路径精准回退）联合守卫。以下各行均由旧版 `e347345` 的 HTTP 路由实测，回归样本存于 [dual-errors.json](../../market-app/src/test/resources/request-contracts/dual-errors.json)。

| 命令 | 同时无效的两处输入（按历史校验顺序） | 双错首码 | 修正第一处后的错误码 |
| --- | --- | --- | --- |
| `merchant.review` | approve 类型、sellerType 枚举 | `JSON_EXPECTED_BOOLEAN` | `INVALID_SELLER_TYPE` |
| `merchant.sellerType` | sellerType 枚举、reason 类型 | `INVALID_SELLER_TYPE` | `JSON_EXPECTED_STRING` |
| `category.save` | scenes 枚举、sortOrder 类型 | `INVALID_SCENE` | `JSON_INTEGER_REQUIRED` |
| `clearance.create` | 资产行 quantity 为零、expiresAt 格式 | `INVALID_QUANTITY` | `INVALID_INSTANT` |
| `clearance.revise` | disclosure.condition 枚举、deliveryMethods 枚举 | `INVALID_CONDITION` | `INVALID_DELIVERY` |
| `wholesale.create` | 阶梯 unitPriceCents 为零、fulfillmentMode 枚举 | `PRICE_MUST_BE_POSITIVE` | `INVALID_FULFILLMENT_MODE` |
| `wholesale.revise` | deliveryMethods 枚举、fulfillmentMode 枚举 | `INVALID_DELIVERY` | `INVALID_FULFILLMENT_MODE` |
| `wholesale.reprice` | 第一个阶梯 unitPriceCents 为零、第二个阶梯 threshold 类型 | `PRICE_MUST_BE_POSITIVE` | `JSON_INTEGER_REQUIRED` |
| `checkout.preview` | 快递地址为空、fromCart 类型 | `INVALID_ADDRESS` | `JSON_EXPECTED_BOOLEAN` |
