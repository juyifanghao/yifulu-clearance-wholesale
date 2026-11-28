# HTTP 请求与历史命令契约

| 注册入口 | HTTP 请求中独立定义的值 |
| --- | --- |
| `merchant.review`、`merchant.sellerType` | 商家类型 |
| `category.save` | 交易场景集合 |
| `clearance.create`、`clearance.revise` | 披露、交付方式、履约模式，创建时另有资产行 |
| `wholesale.create`、`wholesale.revise`、`wholesale.reprice` | 创建与改价共用阶梯，创建与修订共用交付方式和履约模式 |
| `checkout.preview` | 选购行、交付地址与自提信息 |

这 9 个命令在 `market-api` 的 `CommandRequests` 中定义 HTTP 输入。Trigger 严格解码后构造原有 Case 命令。交付、披露、资产行和阶梯仍调用领域构造器做值校验和规范化。Case 继续对规范化后的命令 JSON 计算回执指纹，业务命令码、actor 和幂等键沿用原路径。

其余 64 个注册入口复用既有请求类型。它们使用标量、时间、标量集合或仅由这些类型组成的嵌套行，例如购物车变更行和对账单行。同形请求继续共享，如报价接受和撤回都用 `Commands.QuoteId`。

专用 POST 路由中，注册和登录共用 `Credentials`，微信预支付、查询和关单共用 `PaymentReference`。微信登录、支付模拟、退款、异常退款处置和 PII 重加密使用标量输入。供应商发货、提货码核查和面单申请继续使用 `SupplierApiShip`、`PickupLookup`、`WaybillIssue`。微信通知把原始报文交给验签入口。登出、供应商密钥签发及运行后台任务通过路径、会话或请求头取参。

## 固定的 javaType 和 schema 名称

`CommandSpec.type()` 是路由传给严格解码器的实际 HTTP 类型。`publishedType()` 保留已发布的 Case 类型，导出器据此生成原有 `javaType` 和 OpenAPI 组件引用。例如 `checkout.preview` 仍发布 `com.yifulu.market.cases.Commands$Preview` 和 `#/components/schemas/CommandsPreview`。未来若移动该 Case 类型，须先显式保留这两个已发布标识。客户端继续依赖相同的字段、枚举值、可空标记和组件名。

`CommandRequestContractTest` 递归比对注册请求的字段、类型、集合和枚举，并通过同一 HTTP 路由复用 9 个原 Case 回执。新执行的结算预览还覆盖缺省字段、规范化后的同键重放及修改数量后的幂等冲突。

测试资源 `request-contracts/e347345-checkout-preview.json` 保留了父提交 `e347345` 通过 HTTP 首次执行时的合成请求、幂等键和原始回执。回归测试直接导入这份回执，使用含空白和省略字段的原始请求重放，并用同键修改数量验证 409。

多处输入同时无效时，严格 DTO 解码先于领域构造器校验。例如 `clearance.revise` 同时传入无效的 `disclosure.condition` 和 `deliveryMethods`，旧入口先返回 `INVALID_CONDITION`，新入口先返回 `INVALID_DELIVERY`。两者均为 HTTP 422，均在调用 Case 之前拒绝请求。
