# HTTP 请求与历史命令契约

| 注册入口 | HTTP 请求中独立定义的值 |
| --- | --- |
| `merchant.review`、`merchant.sellerType` | 商家类型 |
| `category.save` | 交易场景集合 |
| `clearance.create`、`clearance.revise` | 披露、交付方式、履约模式，创建时另有资产行 |
| `wholesale.create`、`wholesale.revise`、`wholesale.reprice` | 创建与改价共用阶梯，创建与修订共用交付方式和履约模式 |
| `checkout.preview` | 选购行、交付地址与自提信息 |

这 9 个命令在 `market-api` 的 `CommandRequests` 中定义 HTTP 输入。Trigger 严格解码后构造原有 Case 命令。交付、披露、资产行和阶梯仍调用领域构造器做值校验和规范化。Case 继续对规范化后的命令 JSON 计算回执指纹，业务命令码、actor 和幂等键沿用原路径。

其余 64 个注册入口在 `market-api` 的 `ScalarRequests` 中定义输入。Case 直接接收同一个值，包含购物车变更行和对账单行。暂停和恢复商户共用 `MerchantStatusReason`，报价接受和撤回共用 `QuoteId`，售后撤回与申请退款共用 `AfterSalesId`。该模块仅依赖 `market-types`。

专用 POST 路由的 7 种纯 HTTP 请求归属 `market-api/DedicatedRequests`。注册和登录共用 `Credentials`，微信预支付、查询和关单共用 `PaymentReference`。微信登录、支付模拟、退款、异常退款处置和 PII 重加密使用标量输入。供应商发货、提货码核查和面单申请与 Case 共享 `ScalarRequests` 中的 `SupplierApiShip`、`PickupLookup`、`WaybillIssue`。微信通知把原始报文交给验签入口。登出、供应商密钥签发及运行后台任务通过路径、会话或请求头取参。

## 固定的 javaType 和 schema 名称

每个注册项分别声明解码类和固定的发布名。`type()` 供严格解码，`publishedType()` 提供原 schema 的结构，`publishedName()` 保留原命令后缀。导出器由固定前缀和发布名组合出 `com.yifulu.market.cases.Commands$Preview`、`CommandsPreview` 等标识。两个实际使用 `MerchantStatusReason` 的命令继续分别发布 `MerchantSuspend` 和 `MerchantRestore`。专用路由和嵌套行保留原有 `ApiRouter…`、`Commands…` 组件引用。`javaType` 是稳定的契约标识。兼容范围涵盖 HTTP wire、生成客户端与发布的元数据。本次迁移不提供 JVM 二进制兼容：已编译为引用旧 Case 标量类或旧方法签名的调用方需更新依赖并重新编译，按旧 FQN 反射加载类的代码也需迁移。

## 回放与拒绝矩阵

| 范围 | 历史来源 | 可复核的断言 |
| --- | --- | --- |
| 9 个领域映射入口 | `e347345` 真实 HTTP 写入的 9 份合成回执、原始请求与完整响应数据 | 临时目录打开文件库，按原 actor、key 和 wire 重放，逐条比对完整 data，全部回执及指纹保持相等。预览保留空白和省略字段，同键改变数量返回 409 |
| 同一批 9 个入口的多错输入 | `e347345` 的 27 次 HTTP 观察 | 每个入口分别保留双错、仅修第一处、仅修第二处的 422 错误，见下表 |
| 64 个标量入口 | `743f401` 的 192 次 HTTP 拒绝及旧发布名 | 按入口比对错类型、修第一字段（单字段改发数组）、未知字段及回执总数，详见 [标量矩阵](../../market-app/src/test/resources/request-contracts/743f401-scalar-errors.csv) |
| 全部 73 个命令 | 当前公共 HTTP 入口的角色与状态用例 | 首次执行、回放、鉴权和响应字段由 [HTTP 矩阵](command-http-matrix.csv) 及 `check_command_http_matrix.py` 核对 |
| 旧 73 份独立文件快照 | 本地 `743f401` 公共 HTTP 写入 | 本轮额外回放得到 72 份相同 data，原会话已注销的一份返回 401，73 份库的完整回执列表逐一相等。此项使用本地合成快照 |

`CommandRequestContractTest` 随 `mvn clean verify` 运行。九种历史输入在 [HTTP 样本](../../market-app/src/test/resources/request-contracts/e347345-replay-http.json) 中，配套的[最小文件库](../../market-app/src/test/resources/request-contracts/e347345-replay-store.json)保留九条原回执和鉴权所需的两个商家、一个清仓批次、一个批发报价。所有字段来自合成测试，本地测试密钥加密的商家已还原为明文快照。测试运行时签发临时会话。五个发布产物可用 `python tools/verify.py` 重新导出，再与堆叠基底比较。

## 多处输入同时无效时的首错

映射入口只解析一次 JSON。DTO 转换成功时，Trigger 继续构造原 Case 命令。DTO 转换报错时，Trigger 对同一份已解析字段执行历史类型的严格转换，让较早的嵌套值错误仍能优先返回。如果历史转换成功，入口仍返回 DTO 的拒绝原因。此路径不调用 Case。

以下各行均由旧版 `e347345` 的 HTTP 路由实测。回归测试对每行发送三次请求：双错并存、只修第一处、只修第二处。三次均应返回 422，最后一次再次返回第一处错误，回执数保持不变。样本存于 `request-contracts/dual-errors.json`。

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
